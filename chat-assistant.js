/**
 * PiEEG Neural Feedback Assistant — chat overlay content script
 * ---------------------------------------------------------------------------
 * Connects to PiEEG-agent WebSocket (ws://localhost:8000/ws/chat) to provide
 * a conversational AI copilot that understands your live brain signals.
 *
 * Features:
 * - Natural language chat interface with markdown support
 * - Live brain state awareness (focus, calm, engagement, workload)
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
  const AGENT_WS_URL = `ws://localhost:${AGENT_PORT}/ws/chat`;
  const AGENT_LIVE_WS_URL = `ws://localhost:${AGENT_PORT}/ws/live`;
  const RECONNECT_DELAY_MS = 3000;

  // Idempotent — never double-mount
  if (document.getElementById(CHAT_ASSISTANT_ID)) return;

  // ── State ─────────────────────────────────────────────────────────────────
  let ws = null;
  let liveWs = null;
  let reconnectTimer = null;
  let liveReconnectTimer = null;
  let conversationId = null;
  let messages = [];
  let isBusy = false;
  let isConnected = false;
  let isMinimized = false;
  let brainState = {
    focus: 0,
    calm: 0,
    engagement: 0,
    workload: 0
  };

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

      .brain-state-panel {
        padding: 16px;
        background: linear-gradient(135deg, rgba(0, 194, 220, 0.05), rgba(138, 43, 226, 0.05));
        border-top: 1px solid rgba(255, 255, 255, 0.06);
        border-bottom: 1px solid rgba(255, 255, 255, 0.06);
      }

      .chat-container.minimized .brain-state-panel {
        display: none;
      }

      .brain-state-title {
        font-size: 11px;
        font-weight: 600;
        color: rgba(255, 255, 255, 0.5);
        text-transform: uppercase;
        letter-spacing: 0.5px;
        margin-bottom: 12px;
        display: flex;
        align-items: center;
        gap: 6px;
      }

      .brain-state-title svg {
        width: 14px;
        height: 14px;
        color: #00c2dc;
      }

      .brain-states {
        display: flex;
        flex-direction: column;
        gap: 10px;
      }

      .state-row {
        display: flex;
        align-items: center;
        gap: 10px;
      }

      .state-label {
        font-size: 12px;
        color: rgba(255, 255, 255, 0.7);
        width: 80px;
        flex-shrink: 0;
      }

      .state-bar-container {
        flex: 1;
        height: 6px;
        background: rgba(255, 255, 255, 0.06);
        border-radius: 3px;
        overflow: hidden;
        position: relative;
      }

      .state-bar {
        height: 100%;
        border-radius: 3px;
        transition: width 0.5s ease-out, background 0.3s;
        position: relative;
      }

      .state-bar.focus {
        background: linear-gradient(90deg, #00c2dc, #0099cc);
      }

      .state-bar.calm {
        background: linear-gradient(90deg, #8a2be2, #6a1bb2);
      }

      .state-bar.engagement {
        background: linear-gradient(90deg, #3fb950, #2f9940);
      }

      .state-bar.workload {
        background: linear-gradient(90deg, #d29922, #b28020);
      }

      .state-value {
        font-size: 12px;
        color: rgba(255, 255, 255, 0.9);
        width: 40px;
        text-align: right;
        font-weight: 600;
        flex-shrink: 0;
      }

      .powered-by {
        margin-top: 12px;
        padding-top: 12px;
        border-top: 1px solid rgba(255, 255, 255, 0.04);
        font-size: 10px;
        color: rgba(255, 255, 255, 0.4);
        display: flex;
        align-items: center;
        justify-content: center;
        gap: 6px;
      }

      .powered-by svg {
        width: 12px;
        height: 12px;
        color: #00c2dc;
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
      <div class="brain-state-panel">
        <div class="brain-state-title">
        
          Live Brain State
        </div>
        <div class="brain-states">
          <div class="state-row">
            <div class="state-label">Focus</div>
            <div class="state-bar-container">
              <div class="state-bar focus" data-state="focus" style="width: 0%"></div>
            </div>
            <div class="state-value" data-value="focus">0%</div>
          </div>
          <div class="state-row">
            <div class="state-label">Calm</div>
            <div class="state-bar-container">
              <div class="state-bar calm" data-state="calm" style="width: 0%"></div>
            </div>
            <div class="state-value" data-value="calm">0%</div>
          </div>
          <div class="state-row">
            <div class="state-label">Engagement</div>
            <div class="state-bar-container">
              <div class="state-bar engagement" data-state="engagement" style="width: 0%"></div>
            </div>
            <div class="state-value" data-value="engagement">0%</div>
          </div>
          <div class="state-row">
            <div class="state-label">Workload</div>
            <div class="state-bar-container">
              <div class="state-bar workload" data-state="workload" style="width: 0%"></div>
            </div>
            <div class="state-value" data-value="workload">0%</div>
          </div>
        </div>
        <div class="powered-by">
        
          Powered by PiEEG Agent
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

  // ── WebSocket connection ──────────────────────────────────────────────────
  function connect() {
    if (ws) return;

    updateConnectionStatus('connecting');
    
    try {
      ws = new WebSocket(AGENT_WS_URL);
      
      ws.onopen = () => {
        console.log('[PiEEG Chat] Connected to agent');
        isConnected = true;
        updateConnectionStatus('connected');
        clearBanner();
        
        // Request conversation history
        if (conversationId) {
          ws.send(JSON.stringify({ type: 'load', conversation_id: conversationId }));
        }
      };

      ws.onmessage = (event) => {
        try {
          const data = JSON.parse(event.data);
          handleMessage(data);
        } catch (err) {
          console.error('[PiEEG Chat] Failed to parse message:', err);
        }
      };

      ws.onerror = (err) => {
        console.error('[PiEEG Chat] WebSocket error:', err);
      };

      ws.onclose = () => {
        console.log('[PiEEG Chat] Disconnected from agent');
        ws = null;
        isConnected = false;
        updateConnectionStatus('disconnected');
        showBanner('Disconnected from PiEEG-agent. Reconnecting...', 'error');
        scheduleReconnect();
      };
    } catch (err) {
      console.error('[PiEEG Chat] Failed to connect:', err);
      showBanner('Failed to connect. Make sure PiEEG-agent is running on port 8000.', 'warning');
      scheduleReconnect();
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
    if (ws) {
      ws.close();
      ws = null;
    }
    disconnectLive();
  }

  // ── Live brain state WebSocket ────────────────────────────────────────────
  function connectLive() {
    if (liveWs) return;

    try {
      liveWs = new WebSocket(AGENT_LIVE_WS_URL);
      
      liveWs.onopen = () => {
        console.log('[PiEEG Chat] Connected to live brain state stream');
      };

      liveWs.onmessage = (event) => {
        try {
          const data = JSON.parse(event.data);
          if (data.state) {
            updateBrainState(data.state);
          }
        } catch (err) {
          console.error('[PiEEG Chat] Failed to parse live state:', err);
        }
      };

      liveWs.onerror = (err) => {
        console.error('[PiEEG Chat] Live WebSocket error:', err);
      };

      liveWs.onclose = () => {
        console.log('[PiEEG Chat] Disconnected from live state stream');
        liveWs = null;
        scheduleLiveReconnect();
      };
    } catch (err) {
      console.error('[PiEEG Chat] Failed to connect to live stream:', err);
      scheduleLiveReconnect();
    }
  }

  function scheduleLiveReconnect() {
    if (liveReconnectTimer) return;
    liveReconnectTimer = setTimeout(() => {
      liveReconnectTimer = null;
      connectLive();
    }, RECONNECT_DELAY_MS);
  }

  function disconnectLive() {
    if (liveReconnectTimer) {
      clearTimeout(liveReconnectTimer);
      liveReconnectTimer = null;
    }
    if (liveWs) {
      liveWs.close();
      liveWs = null;
    }
  }

  function updateBrainState(state) {
    // Map PiEEG-agent state names to our display names
    // The agent returns: { focus, relax, engagement, workload, ... }
    // We display: focus, calm (=relax), engagement, workload
    const mappedState = {
      focus: state.focus || 0,
      calm: state.relax || state.calm || 0,
      engagement: state.engagement || 0,
      workload: state.workload || 0
    };

    brainState = mappedState;

    // Update UI bars
    Object.entries(mappedState).forEach(([key, value]) => {
      const pct = Math.round(value * 100);
      const bar = shadow.querySelector(`.state-bar[data-state="${key}"]`);
      const valueEl = shadow.querySelector(`.state-value[data-value="${key}"]`);
      
      if (bar) {
        bar.style.width = `${pct}%`;
      }
      if (valueEl) {
        valueEl.textContent = `${pct}%`;
      }
    });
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
  function handleMessage(data) {
    if (data.type === 'conversation_started') {
      conversationId = data.conversation_id;
      return;
    }

    if (data.type === 'message') {
      const msg = {
        role: data.role,
        content: data.content || '',
        parts: data.parts || [],
      };
      messages.push(msg);
      appendMessage(msg);
      return;
    }

    if (data.type === 'stream_start') {
      isBusy = true;
      appendTypingIndicator();
      return;
    }

    if (data.type === 'content_delta') {
      updateStreamingMessage(data.text);
      return;
    }

    if (data.type === 'stream_end') {
      isBusy = false;
      removeTypingIndicator();
      return;
    }

    if (data.type === 'history') {
      messages = data.messages || [];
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

  function removeTypingIndicator() {
    streamingMessageEl = null;
    scrollToBottom();
  }

  function scrollToBottom() {
    messagesContainer.scrollTop = messagesContainer.scrollHeight;
  }

  // ── Send message ──────────────────────────────────────────────────────────
  function sendMessage() {
    const text = inputEl.value.trim();
    if (!text || !ws || ws.readyState !== WebSocket.OPEN) return;

    const userMsg = { role: 'user', content: text };
    messages.push(userMsg);
    appendMessage(userMsg);

    ws.send(JSON.stringify({ type: 'message', text }));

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
  connectLive();

  console.log('[PiEEG Chat] Neural Feedback Assistant loaded');
})();
