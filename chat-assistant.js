/**
 * PiEEG Neural Feedback Assistant — chat overlay content script
 * ---------------------------------------------------------------------------
 * Connects to PiEEG-agent WebSocket (ws://localhost:8000/ws/chat) to provide
 * a conversational AI copilot that understands your live brain signals.
 *
 * Features:
 * - Natural language chat interface with markdown support
 * - Pattern training guidance
 * - Signal quality insights
 * - Draggable glass morphism UI panel
 *
 * Injected programmatically by popup.js via chrome.scripting.executeScript.
 */
(function () {
  'use strict';

  const CHAT_ASSISTANT_ID = '__pieeg_chat_assistant';
  const AGENT_PORT = 8000;
  // Use the loopback IPv4 literal rather than "localhost": the PiEEG-agent
  // server binds to 127.0.0.1, while "localhost" on Windows resolves to IPv6
  // (::1) first, so a ws://localhost connection can fail or stall.
  const AGENT_HOST = `127.0.0.1:${AGENT_PORT}`;
  const AGENT_WS_URL = `ws://${AGENT_HOST}/ws/chat`;
  const RECONNECT_DELAY_MS = 3000;

  // Idempotent — never double-mount
  if (document.getElementById(CHAT_ASSISTANT_ID)) return;

  // ── State ─────────────────────────────────────────────────────────────────
  let chatPort = null;      // long-lived port to the background SW relay
  let directWs = null;      // fallback when the extension runtime is absent
  let reconnectTimer = null;
  let keepAliveTimer = null;
  let messages = [];
  let isBusy = false;
  let isConnected = false;
  let isMinimized = false;

  // ── Icons (inline SVG) ────────────────────────────────────────────────────
  const ICON = {
    brain: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 2a9 9 0 0 1 7.5 13.5A5 5 0 0 1 14 22h-4a5 5 0 0 1-5.5-6.5A9 9 0 0 1 12 2z"/><path d="M8 12h.01M16 12h.01"/></svg>',
    send: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M22 2L11 13"/><path d="M22 2l-7 20-4-9-9-4z"/></svg>',
    close: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M18 6L6 18M6 6l12 12"/></svg>',
    minimize: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 14h6v6M20 10h-6V4"/></svg>',
    maximize: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M15 3h6v6M9 21H3v-6M21 3l-7 7M3 21l7-7"/></svg>',
    user: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="8" r="5"/><path d="M20 21a8 8 0 1 0-16 0"/></svg>',
    bot: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="11" width="18" height="10" rx="2"/><circle cx="8" cy="15" r="1"/><circle cx="16" cy="15" r="1"/><path d="M9 7h6M12 7V3"/></svg>',
  };

  // ── Shadow host ───────────────────────────────────────────────────────────
  const host = document.createElement('div');
  host.id = CHAT_ASSISTANT_ID;
  Object.assign(host.style, {
    position: 'fixed',
    bottom: '16px',
    right: '16px',
    zIndex: '2147483646', // Just below the brain insights overlay
    pointerEvents: 'auto',
  });
  const shadow = host.attachShadow({ mode: 'open' });

  shadow.innerHTML = `
    <style>
      * {
        margin: 0;
        padding: 0;
        box-sizing: border-box;
        font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', 'Roboto', 'Helvetica', 'Arial', sans-serif;
      }

      :host {
        all: initial;
      }

      .chat-container {
        width: 380px;
        height: 550px;
        background: rgba(10, 14, 20, 0.88);
        backdrop-filter: blur(24px) saturate(180%);
        -webkit-backdrop-filter: blur(24px) saturate(180%);
        border: 1px solid rgba(255, 255, 255, 0.08);
        border-radius: 16px;
        box-shadow:
          0 8px 32px rgba(0, 0, 0, 0.4),
          0 0 0 1px rgba(255, 255, 255, 0.03),
          inset 0 1px 0 rgba(255, 255, 255, 0.04);
        display: flex;
        flex-direction: column;
        overflow: hidden;
        transition: all 0.3s cubic-bezier(0.4, 0, 0.2, 1);
      }

      .chat-container.minimized {
        height: 56px;
      }

      .chat-header {
        padding: 14px 16px;
        background: linear-gradient(135deg, rgba(0, 194, 220, 0.08), rgba(138, 43, 226, 0.08));
        border-bottom: 1px solid rgba(255, 255, 255, 0.06);
        display: flex;
        align-items: center;
        justify-content: space-between;
        cursor: move;
        user-select: none;
      }

      .chat-title {
        display: flex;
        align-items: center;
        gap: 10px;
        font-size: 14px;
        font-weight: 600;
        color: rgba(255, 255, 255, 0.95);
      }

      .chat-title svg {
        width: 20px;
        height: 20px;
        color: #00c2dc;
        animation: pulse-glow 2s ease-in-out infinite;
      }

      @keyframes pulse-glow {
        0%, 100% { opacity: 1; filter: drop-shadow(0 0 4px rgba(0, 194, 220, 0.4)); }
        50% { opacity: 0.7; filter: drop-shadow(0 0 8px rgba(0, 194, 220, 0.6)); }
      }

      .chat-status {
        display: flex;
        align-items: center;
        gap: 6px;
        font-size: 11px;
        color: rgba(255, 255, 255, 0.5);
      }

      .status-dot {
        width: 6px;
        height: 6px;
        border-radius: 50%;
        background: #f85149;
      }

      .status-dot.connected {
        background: #3fb950;
        animation: pulse 2s ease-in-out infinite;
      }

      @keyframes pulse {
        0%, 100% { opacity: 1; }
        50% { opacity: 0.5; }
      }

      .chat-actions {
        display: flex;
        gap: 6px;
      }

      .chat-btn {
        width: 28px;
        height: 28px;
        background: rgba(255, 255, 255, 0.04);
        border: 1px solid rgba(255, 255, 255, 0.08);
        border-radius: 6px;
        cursor: pointer;
        display: flex;
        align-items: center;
        justify-content: center;
        transition: all 0.2s;
      }

      .chat-btn:hover {
        background: rgba(255, 255, 255, 0.08);
        border-color: rgba(255, 255, 255, 0.15);
      }

      .chat-btn svg {
        width: 14px;
        height: 14px;
        color: rgba(255, 255, 255, 0.7);
      }

      .chat-btn:hover svg {
        color: rgba(255, 255, 255, 0.95);
      }

      .chat-messages {
        flex: 1;
        overflow-y: auto;
        padding: 16px;
        display: flex;
        flex-direction: column;
        gap: 12px;
      }

      .chat-container.minimized .chat-messages {
        display: none;
      }

      .chat-messages::-webkit-scrollbar {
        width: 6px;
      }

      .chat-messages::-webkit-scrollbar-track {
        background: transparent;
      }

      .chat-messages::-webkit-scrollbar-thumb {
        background: rgba(255, 255, 255, 0.1);
        border-radius: 3px;
      }

      .chat-messages::-webkit-scrollbar-thumb:hover {
        background: rgba(255, 255, 255, 0.15);
      }

      .message {
        display: flex;
        gap: 10px;
        animation: fadeIn 0.3s ease-out;
      }

      @keyframes fadeIn {
        from {
          opacity: 0;
          transform: translateY(8px);
        }
        to {
          opacity: 1;
          transform: translateY(0);
        }
      }

      .message-avatar {
        width: 32px;
        height: 32px;
        border-radius: 8px;
        background: rgba(255, 255, 255, 0.06);
        display: flex;
        align-items: center;
        justify-content: center;
        flex-shrink: 0;
      }

      .message-avatar svg {
        width: 18px;
        height: 18px;
        color: rgba(255, 255, 255, 0.6);
      }

      .message.user .message-avatar {
        background: linear-gradient(135deg, rgba(0, 194, 220, 0.15), rgba(138, 43, 226, 0.15));
      }

      .message.assistant .message-avatar {
        background: linear-gradient(135deg, rgba(0, 194, 220, 0.1), rgba(138, 43, 226, 0.1));
      }

      .message-content {
        flex: 1;
        min-width: 0;
      }

      .message-text {
        font-size: 13px;
        line-height: 1.5;
        color: rgba(255, 255, 255, 0.85);
        word-wrap: break-word;
      }

      .message-text p {
        margin: 0 0 8px 0;
      }

      .message-text p:last-child {
        margin-bottom: 0;
      }

      .message-text code {
        background: rgba(255, 255, 255, 0.06);
        padding: 2px 6px;
        border-radius: 4px;
        font-size: 12px;
        font-family: 'Menlo', 'Monaco', 'Courier New', monospace;
      }

      .message-text pre {
        background: rgba(0, 0, 0, 0.3);
        padding: 12px;
        border-radius: 8px;
        overflow-x: auto;
        margin: 8px 0;
      }

      .message-text pre code {
        background: none;
        padding: 0;
      }

      .message-text ul, .message-text ol {
        margin: 8px 0;
        padding-left: 20px;
      }

      .message-text li {
        margin: 4px 0;
      }

      .message-text strong {
        color: rgba(255, 255, 255, 0.95);
        font-weight: 600;
      }

      .message-text a {
        color: #00c2dc;
        text-decoration: none;
      }

      .message-text a:hover {
        text-decoration: underline;
      }

      .typing-indicator {
        display: flex;
        gap: 4px;
        padding: 8px 0;
      }

      .typing-dot {
        width: 6px;
        height: 6px;
        border-radius: 50%;
        background: rgba(255, 255, 255, 0.4);
        animation: typing 1.4s ease-in-out infinite;
      }

      .typing-dot:nth-child(2) {
        animation-delay: 0.2s;
      }

      .typing-dot:nth-child(3) {
        animation-delay: 0.4s;
      }

      @keyframes typing {
        0%, 60%, 100% {
          transform: translateY(0);
          opacity: 0.4;
        }
        30% {
          transform: translateY(-8px);
          opacity: 1;
        }
      }

      .welcome-message {
        text-align: center;
        padding: 40px 20px;
        color: rgba(255, 255, 255, 0.5);
      }

      .welcome-message svg {
        width: 48px;
        height: 48px;
        color: rgba(0, 194, 220, 0.4);
        margin-bottom: 16px;
      }

      .welcome-message h3 {
        font-size: 15px;
        font-weight: 600;
        color: rgba(255, 255, 255, 0.7);
        margin-bottom: 8px;
      }

      .welcome-message p {
        font-size: 12px;
        line-height: 1.5;
      }

      .suggestions {
        display: flex;
        flex-wrap: wrap;
        gap: 6px;
        margin-top: 12px;
      }

      .suggestion-chip {
        background: rgba(255, 255, 255, 0.04);
        border: 1px solid rgba(255, 255, 255, 0.08);
        border-radius: 12px;
        padding: 6px 12px;
        font-size: 11px;
        color: rgba(255, 255, 255, 0.6);
        cursor: pointer;
        transition: all 0.2s;
      }

      .suggestion-chip:hover {
        background: rgba(0, 194, 220, 0.1);
        border-color: rgba(0, 194, 220, 0.3);
        color: rgba(255, 255, 255, 0.9);
      }

      .chat-input-container {
        padding: 12px 16px;
        background: rgba(0, 0, 0, 0.2);
        border-top: 1px solid rgba(255, 255, 255, 0.06);
      }

      .chat-container.minimized .chat-input-container {
        display: none;
      }

      .chat-input-wrapper {
        display: flex;
        gap: 8px;
        align-items: flex-end;
      }

      .chat-input {
        flex: 1;
        background: rgba(255, 255, 255, 0.04);
        border: 1px solid rgba(255, 255, 255, 0.08);
        border-radius: 10px;
        padding: 10px 12px;
        color: rgba(255, 255, 255, 0.9);
        font-size: 13px;
        resize: none;
        max-height: 120px;
        transition: all 0.2s;
      }

      .chat-input:focus {
        outline: none;
        background: rgba(255, 255, 255, 0.06);
        border-color: rgba(0, 194, 220, 0.4);
      }

      .chat-input::placeholder {
        color: rgba(255, 255, 255, 0.3);
      }

      .send-btn {
        width: 36px;
        height: 36px;
        background: linear-gradient(135deg, #00c2dc, #8a2be2);
        border: none;
        border-radius: 8px;
        cursor: pointer;
        display: flex;
        align-items: center;
        justify-content: center;
        transition: all 0.2s;
        flex-shrink: 0;
      }

      .send-btn:hover {
        transform: translateY(-2px);
        box-shadow: 0 4px 12px rgba(0, 194, 220, 0.3);
      }

      .send-btn:disabled {
        opacity: 0.4;
        cursor: not-allowed;
        transform: none;
      }

      .send-btn svg {
        width: 16px;
        height: 16px;
        color: white;
      }

      .connection-banner {
        padding: 8px 16px;
        background: rgba(248, 81, 73, 0.1);
        border-bottom: 1px solid rgba(248, 81, 73, 0.2);
        font-size: 11px;
        color: rgba(255, 255, 255, 0.7);
        text-align: center;
      }

      .chat-container.minimized .connection-banner {
        display: none;
      }

      .connection-banner.warning {
        background: rgba(210, 153, 34, 0.1);
        border-color: rgba(210, 153, 34, 0.2);
      }
    </style>

    <div class="chat-container">
      <div class="chat-header">
        <div class="chat-title">
        
          <div>
            <div>Neural Feedback Assistant</div>
            <div class="chat-status">
              <span class="status-dot"></span>
              <span class="status-text">Connecting...</span>
            </div>
          </div>
        </div>
        <div class="chat-actions">
          <button class="chat-btn minimize-btn" title="Minimize">
            ${ICON.minimize}
          </button>
          <button class="chat-btn close-btn" title="Close">
            ${ICON.close}
          </button>
        </div>
      </div>
      <div class="connection-banner" style="display: none;"></div>
      <div class="chat-messages">
        <div class="welcome-message">
        
          <h3>Neural Feedback Assistant</h3>
          <p>Powered by PiEEG Agent</p>
          <div class="suggestions">
            <div class="suggestion-chip" data-msg="What is my brain doing right now?">Current state</div>
            <div class="suggestion-chip" data-msg="How is my signal quality?">Signal quality</div>
            <div class="suggestion-chip" data-msg="Am I in a focused state?">Focus check</div>
          </div>
        </div>
      </div>
      <div class="chat-input-container">
        <div class="chat-input-wrapper">
          <textarea class="chat-input" placeholder="Ask about your brain signals..." rows="1"></textarea>
          <button class="send-btn" title="Send message">
            ${ICON.send}
          </button>
        </div>
      </div>
    </div>
  `;

  // ── DOM references ────────────────────────────────────────────────────────
  const container = shadow.querySelector('.chat-container');
  const header = shadow.querySelector('.chat-header');
  const statusDot = shadow.querySelector('.status-dot');
  const statusText = shadow.querySelector('.status-text');
  const messagesContainer = shadow.querySelector('.chat-messages');
  const inputEl = shadow.querySelector('.chat-input');
  const sendBtn = shadow.querySelector('.send-btn');
  const closeBtn = shadow.querySelector('.close-btn');
  const minimizeBtn = shadow.querySelector('.minimize-btn');
  const banner = shadow.querySelector('.connection-banner');

  // ── Socket connection ─────────────────────────────────────────────────────
  // A content script on an HTTPS page can't open an insecure ws:// socket
  // (mixed-content block), so route through the background service worker,
  // which has no such restriction — the same trick the spectrum proxy uses.
  // Fall back to a direct WebSocket when the extension runtime is unavailable
  // (e.g. the script running on the agent's own http://localhost page).
  function connect() {
    if (chatPort || directWs) return;
    updateConnectionStatus('connecting');

    const canProxy =
      typeof chrome !== 'undefined' && chrome.runtime && chrome.runtime.connect;

    if (canProxy) {
      try {
        chatPort = chrome.runtime.connect({ name: 'pieeg-chat' });
        chatPort.onMessage.addListener(onPortMessage);
        chatPort.onDisconnect.addListener(onPortDisconnect);
        chatPort.postMessage({ type: 'connect', url: AGENT_WS_URL });
        startKeepAlive();
        return;
      } catch (err) {
        console.error('[PiEEG Chat] SW relay unavailable, using direct WS:', err);
        chatPort = null;
      }
    }

    connectDirect();
  }

  function connectDirect() {
    try {
      directWs = new WebSocket(AGENT_WS_URL);
      directWs.onopen = onSocketOpen;
      directWs.onmessage = (event) => onSocketData(event.data);
      directWs.onerror = (err) => console.error('[PiEEG Chat] WebSocket error:', err);
      directWs.onclose = () => {
        directWs = null;
        onSocketClose();
      };
    } catch (err) {
      console.error('[PiEEG Chat] Failed to connect:', err);
      showBanner('Failed to connect. Make sure PiEEG-agent is running on port 8000.', 'warning');
      scheduleReconnect();
    }
  }

  function onPortMessage(msg) {
    if (!msg) return;
    if (msg.type === 'open') return onSocketOpen();
    if (msg.type === 'message') return onSocketData(msg.data);
    if (msg.type === 'error') {
      console.error('[PiEEG Chat] WebSocket error (relay)');
      return;
    }
    if (msg.type === 'close') return onSocketClose();
  }

  function onPortDisconnect() {
    chatPort = null;
    onSocketClose();
  }

  function onSocketOpen() {
    console.log('[PiEEG Chat] Connected to agent');
    isConnected = true;
    updateConnectionStatus('connected');
    clearBanner();
  }

  function onSocketData(raw) {
    try {
      handleMessage(JSON.parse(raw));
    } catch (err) {
      console.error('[PiEEG Chat] Failed to parse message:', err);
    }
  }

  function onSocketClose() {
    console.log('[PiEEG Chat] Disconnected from agent');
    isConnected = false;
    // Drop any half-streamed assistant bubble so it doesn't dangle.
    if (isBusy) {
      isBusy = false;
      if (streamingMessageEl) {
        streamingMessageEl.remove();
        streamingMessageEl = null;
      }
      streamingText = '';
    }
    updateConnectionStatus('disconnected');
    showBanner('Disconnected from PiEEG-agent. Reconnecting...', 'error');
    scheduleReconnect();
  }

  // Send a framed object over whichever transport is live.
  function sendSocket(obj) {
    const data = JSON.stringify(obj);
    if (chatPort) {
      chatPort.postMessage({ type: 'send', data });
    } else if (directWs && directWs.readyState === WebSocket.OPEN) {
      directWs.send(data);
    }
  }

  // A periodic port message keeps the MV3 service worker from idling out and
  // tearing down the relayed socket mid-session.
  function startKeepAlive() {
    stopKeepAlive();
    keepAliveTimer = setInterval(() => {
      if (chatPort) {
        try {
          chatPort.postMessage({ type: 'ping' });
        } catch (err) {
          /* port already gone */
        }
      }
    }, 20000);
  }

  function stopKeepAlive() {
    if (keepAliveTimer) {
      clearInterval(keepAliveTimer);
      keepAliveTimer = null;
    }
  }

  function scheduleReconnect() {
    if (reconnectTimer) return;
    reconnectTimer = setTimeout(() => {
      reconnectTimer = null;
      connect();
    }, RECONNECT_DELAY_MS);
  }

  function disconnect() {
    if (reconnectTimer) {
      clearTimeout(reconnectTimer);
      reconnectTimer = null;
    }
    stopKeepAlive();
    if (chatPort) {
      try {
        chatPort.postMessage({ type: 'close' });
        chatPort.disconnect();
      } catch (err) {
        /* port already gone */
      }
      chatPort = null;
    }
    if (directWs) {
      directWs.close();
      directWs = null;
    }
    isConnected = false;
  }

  function updateConnectionStatus(status) {
    if (status === 'connected') {
      statusDot.classList.add('connected');
      statusText.textContent = 'Live';
    } else if (status === 'connecting') {
      statusDot.classList.remove('connected');
      statusText.textContent = 'Connecting...';
    } else {
      statusDot.classList.remove('connected');
      statusText.textContent = 'Offline';
    }
  }

  function showBanner(text, type) {
    banner.textContent = text;
    banner.className = `connection-banner ${type === 'warning' ? 'warning' : ''}`;
    banner.style.display = 'block';
  }

  function clearBanner() {
    banner.style.display = 'none';
  }

  // ── Message handling ──────────────────────────────────────────────────────
  // Protocol mirrors PiEEG-agent's /ws/chat endpoint, which streams copilot
  // events: token (text delta), tool_start, tool_result, model_switch, done
  // (full text + usage) and error (detail).
  function handleMessage(data) {
    switch (data.type) {
      case 'token':
        onToken(data.text || '');
        return;

      case 'tool_start':
        showToolStatus(data.name);
        return;

      case 'tool_result':
        // Tool finished; keep the typing indicator until tokens arrive.
        return;

      case 'model_switch':
        // The copilot escalated to a stronger model — no UI change needed.
        return;

      case 'done':
        onDone(data.text || '');
        return;

      case 'error':
        onError(data.detail || 'Something went wrong.');
        return;

      case 'reset':
        messages = [];
        renderMessages();
        return;
    }
  }

  function renderMessages() {
    const welcome = messagesContainer.querySelector('.welcome-message');
    if (welcome) welcome.remove();

    messagesContainer.innerHTML = '';
    messages.forEach(msg => appendMessage(msg, false));
    scrollToBottom();
  }

  function appendMessage(msg, scroll = true) {
    const welcome = messagesContainer.querySelector('.welcome-message');
    if (welcome) welcome.remove();

    const messageEl = document.createElement('div');
    messageEl.className = `message ${msg.role}`;

    const avatarIcon = msg.role === 'user' ? ICON.user : ICON.bot;
    const content = formatMessageContent(msg);

    messageEl.innerHTML = `
      <div class="message-avatar">${avatarIcon}</div>
      <div class="message-content">
        <div class="message-text">${content}</div>
      </div>
    `;

    messagesContainer.appendChild(messageEl);
    if (scroll) scrollToBottom();
  }

  function formatMessageContent(msg) {
    if (msg.parts && msg.parts.length > 0) {
      return msg.parts
        .filter(p => p.kind === 'text')
        .map(p => formatMarkdown(p.text))
        .join('');
    }
    return formatMarkdown(msg.content || '');
  }

  function formatMarkdown(text) {
    // Simple markdown parser (you can replace with a library like marked.js if needed)
    return text
      .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
      .replace(/\*(.+?)\*/g, '<em>$1</em>')
      .replace(/`(.+?)`/g, '<code>$1</code>')
      .replace(/\n/g, '<br>');
  }

  let streamingMessageEl = null;
  let streamingText = '';

  function appendTypingIndicator() {
    const messageEl = document.createElement('div');
    messageEl.className = 'message assistant';
    messageEl.innerHTML = `
      <div class="message-avatar">${ICON.bot}</div>
      <div class="message-content">
        <div class="typing-indicator">
          <div class="typing-dot"></div>
          <div class="typing-dot"></div>
          <div class="typing-dot"></div>
        </div>
      </div>
    `;
    messagesContainer.appendChild(messageEl);
    streamingMessageEl = messageEl;
    scrollToBottom();
  }

  // The agent streams a tool_start event while it queries your brain signals.
  // Surface it as a transient hint inside the pending assistant bubble.
  function showToolStatus(name) {
    if (!streamingMessageEl || streamingText) return;
    const contentEl = streamingMessageEl.querySelector('.message-content');
    if (contentEl) {
      const label = name ? `Reading ${name}…` : 'Reading brain signals…';
      contentEl.innerHTML = `<div class="message-text" style="opacity:0.6;font-style:italic;">${label}</div>`;
    }
    scrollToBottom();
  }

  function onToken(delta) {
    if (!streamingMessageEl) appendTypingIndicator();
    streamingText += delta;
    updateStreamingMessage(streamingText);
  }

  function onDone(finalText) {
    const text = finalText || streamingText;
    if (text) {
      updateStreamingMessage(text);
      messages.push({ role: 'assistant', content: text });
    } else if (streamingMessageEl) {
      streamingMessageEl.remove();
    }
    streamingMessageEl = null;
    streamingText = '';
    isBusy = false;
  }

  function onError(detail) {
    if (streamingMessageEl) streamingMessageEl.remove();
    streamingMessageEl = null;
    streamingText = '';
    isBusy = false;
    const msg = { role: 'assistant', content: `⚠️ ${detail}` };
    messages.push(msg);
    appendMessage(msg);
  }

  function updateStreamingMessage(text) {
    if (!streamingMessageEl) {
      const messageEl = document.createElement('div');
      messageEl.className = 'message assistant';
      messageEl.innerHTML = `
        <div class="message-avatar">${ICON.bot}</div>
        <div class="message-content">
          <div class="message-text">${formatMarkdown(text)}</div>
        </div>
      `;
      messagesContainer.appendChild(messageEl);
      streamingMessageEl = messageEl;
    } else {
      const contentEl = streamingMessageEl.querySelector('.message-content');
      if (contentEl) {
        contentEl.innerHTML = `<div class="message-text">${formatMarkdown(text)}</div>`;
      }
    }
    scrollToBottom();
  }

  function scrollToBottom() {
    messagesContainer.scrollTop = messagesContainer.scrollHeight;
  }

  // ── Send message ──────────────────────────────────────────────────────────
  function sendMessage() {
    const text = inputEl.value.trim();
    if (!text || !isConnected || isBusy) return;

    const userMsg = { role: 'user', content: text };
    messages.push(userMsg);
    appendMessage(userMsg);

    // PiEEG-agent /ws/chat expects { message: "..." }.
    sendSocket({ message: text });

    streamingText = '';
    isBusy = true;
    appendTypingIndicator();

    inputEl.value = '';
    inputEl.style.height = 'auto';
    inputEl.focus();
  }

  // ── Event handlers ────────────────────────────────────────────────────────
  sendBtn.addEventListener('click', sendMessage);

  inputEl.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      sendMessage();
    }
  });

  inputEl.addEventListener('input', () => {
    inputEl.style.height = 'auto';
    inputEl.style.height = inputEl.scrollHeight + 'px';
  });

  closeBtn.addEventListener('click', () => {
    disconnect();
    host.remove();
  });

  minimizeBtn.addEventListener('click', () => {
    isMinimized = !isMinimized;
    container.classList.toggle('minimized', isMinimized);
    minimizeBtn.innerHTML = isMinimized ? ICON.maximize : ICON.minimize;
  });

  // Suggestion chips
  shadow.addEventListener('click', (e) => {
    const chip = e.target.closest('.suggestion-chip');
    if (chip) {
      const msg = chip.dataset.msg;
      if (msg) {
        inputEl.value = msg;
        sendMessage();
      }
    }
  });

  // ── Dragging ──────────────────────────────────────────────────────────────
  let isDragging = false;
  let dragOffsetX = 0;
  let dragOffsetY = 0;

  header.addEventListener('mousedown', (e) => {
    if (e.target.closest('.chat-btn')) return;
    isDragging = true;
    const rect = host.getBoundingClientRect();
    dragOffsetX = e.clientX - rect.left;
    dragOffsetY = e.clientY - rect.top;
    header.style.cursor = 'grabbing';
  });

  document.addEventListener('mousemove', (e) => {
    if (!isDragging) return;
    const x = e.clientX - dragOffsetX;
    const y = e.clientY - dragOffsetY;
    host.style.left = `${x}px`;
    host.style.top = `${y}px`;
    host.style.right = 'auto';
    host.style.bottom = 'auto';
  });

  document.addEventListener('mouseup', () => {
    if (isDragging) {
      isDragging = false;
      header.style.cursor = 'move';
    }
  });

  // ── Init ──────────────────────────────────────────────────────────────────
  document.body.appendChild(host);
  connect();

  console.log('[PiEEG Chat] Neural Feedback Assistant loaded');
})();
