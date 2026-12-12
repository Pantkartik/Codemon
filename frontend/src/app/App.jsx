import { authFetch, claimTabId } from '../features/auth/tabSession.js';
import "./App.css";
import Editor from "@monaco-editor/react";
import { MonacoBinding } from "y-monaco";
import { useRef, useMemo, useState, useEffect } from "react";
import * as Y from "yjs";
import { SocketIOProvider } from "y-socket.io";
import { io } from "socket.io-client";
import OrgsView from "../features/orgs/OrgsView";
import PresenceBar from "../features/presence/PresenceBar";
import { useRemoteCursorStyles } from "../features/presence/useRemoteCursorStyles";
import { createActivityTracker } from "../features/presence/activity";

const INVITE_PATH = /^\/join\/([\w-]{20,128})$/;

// --- Helper for Folder Tree Parsing ---
const buildFileTree = (paths) => {
  const root = { name: "root", type: "folder", path: "", children: {} };
  paths.forEach(filePath => {
    const parts = filePath.split('/');
    let current = root;
    parts.forEach((part, index) => {
      if (index === parts.length - 1) {
        current.children[part] = { name: part, type: "file", path: filePath };
      } else {
        if (!current.children[part]) {
          current.children[part] = { name: part, type: "folder", path: parts.slice(0, index + 1).join('/'), children: {} };
        }
        current = current.children[part];
      }
    });
  });
  return root;
};

// --- Recursive Folder Tree Component ---
const FileTreeNode = ({ node, level, activeFile, setActiveFile, collapsedFolders, toggleFolder, onCreateNode, onDeleteNode, creatingInPath, setCreatingInPath, handleCreateSubmit }) => {
  const paddingLeft = level * 12 + 12 + "px";
  
  if (node.type === "file") {
    return (
      <div 
        onClick={() => setActiveFile(node.path)} 
        className={`file-tree-item py-1.5 text-xs font-mono rounded cursor-pointer mb-0.5 flex items-center gap-2 pr-2 ${activeFile === node.path ? 'bg-zinc-800 text-zinc-100' : 'text-zinc-400 hover:bg-zinc-800/50'}`}
        style={{ paddingLeft }}
      >
        <svg className="w-3.5 h-3.5 text-zinc-500 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M7 21h10a2 2 0 002-2V9.414a1 1 0 00-.293-.707l-5.414-5.414A1 1 0 0012.586 3H7a2 2 0 00-2 2v14a2 2 0 002 2z" /></svg>
        <span className="truncate flex-1">{node.name}</span>
        <div className="explorer-actions" onClick={e => e.stopPropagation()}>
          <button onClick={() => onDeleteNode(node.path, false)} className="explorer-btn" title="Delete File">
            <svg className="w-3 h-3" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16" /></svg>
          </button>
        </div>
      </div>
    );
  }
  
  const isCollapsed = collapsedFolders[node.path];
  const isCreatingHere = creatingInPath === node.path;

  return (
    <div className="file-tree-item">
      <div 
        className="py-1.5 text-[11px] font-bold tracking-wide uppercase text-zinc-500 hover:text-zinc-300 cursor-pointer flex items-center gap-1.5 mb-0.5 pr-2"
        style={{ paddingLeft: (level * 12 + 8) + "px" }}
        onClick={() => toggleFolder(node.path)}
      >
        <svg className={`w-3 h-3 transition-transform ${isCollapsed ? '-rotate-90' : 'rotate-0'}`} fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" /></svg>
        <svg className="w-3.5 h-3.5" fill="currentColor" viewBox="0 0 20 20"><path d="M2 6a2 2 0 012-2h4l2 2h6a2 2 0 012 2v8a2 2 0 01-2 2H4a2 2 0 01-2-2V6z"/></svg>
        <span className="truncate flex-1">{node.name}</span>
        
        <div className="explorer-actions" onClick={e => e.stopPropagation()}>
          <button onClick={() => onCreateNode(node.path)} className="explorer-btn" title="New File">
            <svg className="w-3 h-3" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 4v16m8-8H4" /></svg>
          </button>
          <button onClick={() => onDeleteNode(node.path, true)} className="explorer-btn" title="Delete Folder">
            <svg className="w-3 h-3" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16" /></svg>
          </button>
        </div>
      </div>

      {!isCollapsed && (
        <>
          {isCreatingHere && (
             <div style={{ paddingLeft: ((level+1) * 12 + 12) + "px" }} className="mb-1 pr-2">
                <form onSubmit={handleCreateSubmit}>
                   <input type="text" id="inline-create-input" placeholder="filename.js" className="input-clean w-full px-2 py-1 text-xs rounded border border-emerald-500/30 font-mono" autoFocus onBlur={() => setCreatingInPath(null)} />
                </form>
             </div>
          )}
          {Object.values(node.children).map(child => (
            <FileTreeNode key={child.name} node={child} level={level + 1} activeFile={activeFile} setActiveFile={setActiveFile} collapsedFolders={collapsedFolders} toggleFolder={toggleFolder} onCreateNode={onCreateNode} onDeleteNode={onDeleteNode} creatingInPath={creatingInPath} setCreatingInPath={setCreatingInPath} handleCreateSubmit={handleCreateSubmit} />
          ))}
        </>
      )}
    </div>
  );
};


function App() {
  const [view, setView] = useState('onboarding'); 
  const [authReady, setAuthReady] = useState(false);
  const [authMode, setAuthMode] = useState('login');
  const [authStep, setAuthStep] = useState('credentials');
  const [authIdentifier, setAuthIdentifier] = useState("");
  const [password, setPassword] = useState("");
  const [otp, setOtp] = useState("");
  const [pendingOtpEmail, setPendingOtpEmail] = useState("");
  const [authError, setAuthError] = useState("");
  const [authMessage, setAuthMessage] = useState("");
  const [accessToken, setAccessToken] = useState(null);
  const [tokenLifetime, setTokenLifetime] = useState(600); // seconds, as reported by the server
  const isAuthenticated = Boolean(accessToken);
  const [username, setUsername] = useState("");
  const [email, setEmail] = useState("");

  // Socket & Connection
  const [socket, setSocket] = useState(null);
  const [activeRoomLabel, setActiveRoomLabel] = useState("");
  const [awarenessState, setAwarenessState] = useState(null);
  const [inviteToken, setInviteToken] = useState(() => INVITE_PATH.exec(window.location.pathname)?.[1] ?? null);
  const socketRef = useRef(null);
  const accessTokenRef = useRef(null);
  const userIdRef = useRef(null);
  const pendingJoinRef = useRef(null);
  const joinRequestRef = useRef(false);
  accessTokenRef.current = accessToken;
  
  // Lobby State
  const [rooms, setRooms] = useState([]);
  const [showCreateModal, setShowCreateModal] = useState(false);
  const [createRoomType, setCreateRoomType] = useState('public');
  const [createRoomId, setCreateRoomId] = useState("");
  const [createPasskey, setCreatePasskey] = useState("");
  const [createRoomError, setCreateRoomError] = useState("");
  const [isCreatingRoom, setIsCreatingRoom] = useState(false);
  const isCreatingRoomRef = useRef(false);
  const [joinModalRoom, setJoinModalRoom] = useState(null);
  const [joinPasskey, setJoinPasskey] = useState("");
  const [joinStatus, setJoinStatus] = useState(""); 
  const [isJoinPending, setIsJoinPending] = useState(false);
  const [passkeyError, setPasskeyError] = useState("");

  // Room State
  const [activeRoomId, setActiveRoomId] = useState(null);
  const [isAdmin, setIsAdmin] = useState(false);
  const [pendingRequests, setPendingRequests] = useState([]);
  const [users, setUsers] = useState([]);
  const [showUsersDropup, setShowUsersDropup] = useState(false);
  
  // IDE State
  const [filesList, setFilesList] = useState([]);
  const [activeFile, setActiveFile] = useState("main.js");
  const [collapsedFolders, setCollapsedFolders] = useState({});
  const [creatingInPath, setCreatingInPath] = useState(null); // path string (e.g. "src" or "" for root)
  const [showHistory, setShowHistory] = useState(false);
  const [fileHistory, setFileHistory] = useState([]);
  
  // Global Search State
  const [showSearch, setShowSearch] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [searchResults, setSearchResults] = useState([]);

  // GitHub State
  const [showGithubModal, setShowGithubModal] = useState(false);
  const [ghToken, setGhToken] = useState("");
  const [ghRepo, setGhRepo] = useState("");
  const [ghCommitMsg, setGhCommitMsg] = useState("");
  const [ghStatus, setGhStatus] = useState("");

  const editorRef = useRef(null);
  const bindingRef = useRef(null);
  const providerRef = useRef(null);
  const decorationsRef = useRef([]);
  const activeLineDecorationRef = useRef([]);
  const typingTimerRef = useRef(null);

  const ydoc = useMemo(() => new Y.Doc(), []);
  const yFiles = useMemo(() => ydoc.getMap("files"), [ydoc]);
  const yBlame = useMemo(() => ydoc.getMap("blame"), [ydoc]);
  const yHistory = useMemo(() => ydoc.getMap("history"), [ydoc]);
  const [editorInstance, setEditorInstance] = useState(null);
  useRemoteCursorStyles(awarenessState, editorInstance);

  const completeAuthentication = (data) => {
    accessTokenRef.current = data.accessToken;
    setAccessToken(data.accessToken);
    if (data.expiresIn) setTokenLifetime(data.expiresIn);
    userIdRef.current = data.user.id;
    setUsername(data.user.username);
    setEmail(data.user.email);
    setPassword("");
    setOtp("");
    setAuthStep('credentials');
    setAuthError("");
    setAuthMessage("");
    setView(INVITE_PATH.test(window.location.pathname) ? 'orgs' : 'lobby');
  };

  useEffect(() => {
    let cancelled = false;
    const restoreSession = async () => {
      try {
        await claimTabId(); // a duplicated tab must not inherit its source tab's session
        const res = await authFetch('/api/auth/refresh-token', { method: 'POST' });
        const data = await res.json().catch(() => ({}));
        if (!cancelled && res.ok && data.accessToken && data.user) {
          completeAuthentication(data);
        } else if (!cancelled && res.status !== 401) {
          setAuthError(data.message || "Could not restore your session. Please sign in.");
        }
      } catch {
        if (!cancelled) setAuthError("Could not connect to the authentication service.");
      } finally {
        if (!cancelled) setAuthReady(true);
      }
    };
    restoreSession();
    return () => { cancelled = true; };
  }, []);

  const handleAuthSubmit = async (e) => {
    e.preventDefault();
    setAuthError("");
    setAuthMessage("");
    try {
      const body = authMode === 'register'
        ? { username: authIdentifier.trim(), email: email.trim(), password }
        : { identifier: authIdentifier.trim(), password };
      const res = await authFetch(`/api/auth/${authMode}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body)
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.message || "Authentication failed.");
      // Email verification disabled on the server: the response already carries a session.
      if (data.accessToken && data.user) return completeAuthentication(data);
      setPendingOtpEmail(data.email);
      setEmail(data.email);
      setAuthStep('otp');
      setOtp("");
      setAuthMessage(data.message || "Enter the verification code sent to your email.");
    } catch (error) {
      setAuthError(error.message || "Could not reach the authentication service.");
    }
  };

  const handleVerifyOtp = async (e) => {
    e.preventDefault();
    setAuthError("");
    try {
      const res = await authFetch('/api/auth/verify-otp', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: pendingOtpEmail, otp })
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.message || "Could not verify the code.");
      completeAuthentication(data);
    } catch (error) {
      setAuthError(error.message || "Could not reach the authentication service.");
    }
  };

  const handleResendOtp = async () => {
    setAuthError("");
    setAuthMessage("");
    try {
      const res = await authFetch('/api/auth/send-otp', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: pendingOtpEmail })
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.message || "Could not send a new code.");
      setAuthMessage(data.message);
    } catch (error) {
      setAuthError(error.message || "Could not reach the authentication service.");
    }
  };

  const handleLogout = async () => {
    try {
      await authFetch('/api/auth/logout', { method: 'POST' });
    } finally {
      accessTokenRef.current = null;
      userIdRef.current = null;
      setAccessToken(null);
      setUsername("");
      setEmail("");
      setView('onboarding');
      setPendingRequests([]);
      setActiveRoomId(null);
      setIsAdmin(false);
      setAuthStep('credentials');
      setAuthMode('login');
      setAuthMessage("");
      setAuthError("");
    }
  };

  // The refresh cookie is httpOnly and rotated on every use, so a refresh is a POST that the browser
  // authenticates by itself. Concurrent callers share one request: two simultaneous rotations of the
  // same cookie would look like token theft to the server.
  const refreshInFlight = useRef(null);
  const forceSignOut = () => {
    accessTokenRef.current = null;
    setAccessToken(null);
    setView('onboarding');
    setAuthError("Your session expired. Please sign in again.");
  };
  const refreshAccessToken = () => {
    refreshInFlight.current ??= (async () => {
      try {
        const res = await authFetch('/api/auth/refresh-token', { method: 'POST' });
        const data = await res.json().catch(() => ({}));
        if (!res.ok || !data.accessToken) throw new Error(data.message || "Session expired.");
        // Defence in depth: a refresh may never change who this tab is. Per-tab cookies make this
        // impossible today; if it ever happens, sign out rather than act as someone else.
        if (data.user && userIdRef.current && data.user.id !== userIdRef.current) throw new Error("Account changed. Sign in again.");
        accessTokenRef.current = data.accessToken;
        setAccessToken(data.accessToken);
        if (data.expiresIn) setTokenLifetime(data.expiresIn);
        if (data.user) {
          setUsername(data.user.username);
          setEmail(data.user.email);
        }
        return data.accessToken;
      } finally {
        refreshInFlight.current = null;
      }
    })();
    return refreshInFlight.current;
  };

  // Renew at 80% of the token's life, before it expires, using the lifetime the server reports.
  useEffect(() => {
    if (!accessToken) return;
    const timeout = setTimeout(() => { refreshAccessToken().catch(forceSignOut); }, Math.max(10, tokenLifetime * 0.8) * 1000);
    return () => clearTimeout(timeout);
  }, [accessToken, tokenLifetime]);

  // Live sockets only check the token when they connect, so hand them each renewed token. The server
  // disconnects a socket whose token expires; those reconnect below.
  useEffect(() => {
    if (!accessToken) return;
    if (socketRef.current) {
      socketRef.current.auth = { token: accessToken };
      socketRef.current.emit('reauth', accessToken);
    }
    if (providerRef.current) {
      providerRef.current.socket.auth = { token: accessToken, roomId: activeRoomId };
      providerRef.current.socket.emit('reauth', accessToken);
    }
  }, [accessToken, activeRoomId]);

  useEffect(() => {
    if (!isAuthenticated) return;
    const s = io(import.meta.env.PROD ? undefined : "http://localhost:3000", {
      auth: { token: accessTokenRef.current }
    });
    socketRef.current = s;
    setSocket(s);

    const onConnect = () => {
      const pendingJoin = pendingJoinRef.current;
      if (pendingJoin) {
        pendingJoinRef.current = null;
        s.emit('join-room-req', pendingJoin);
      }
    };

    s.on('join-decision', (res) => {
      joinRequestRef.current = false;
      setIsJoinPending(false);
      if (res.success) {
        setIsAdmin(res.isAdmin);
        setJoinModalRoom(null);
        setJoinStatus("");
        setView('workspace');
      } else {
        setJoinStatus(res.message);
        setActiveRoomId(null);
      }
    });
    s.on('join-pending', ({ message }) => setJoinStatus(message));
    s.on('connect', onConnect);
    // The server ends a socket when its token expires or its session is revoked, and socket.io does not
    // auto-reconnect after a server-initiated disconnect. Try one refresh: it succeeds after an expiry and
    // fails after a revocation, which signs the user out.
    s.on('disconnect', (reason) => {
      if (reason !== 'io server disconnect') return;
      refreshAccessToken().then((token) => { s.auth = { token }; s.connect(); }, forceSignOut);
    });
    s.on('connect_error', (error) => {
      if (pendingJoinRef.current || joinRequestRef.current) {
        pendingJoinRef.current = null;
        setIsJoinPending(false);
        joinRequestRef.current = false;
        setJoinStatus(error.message || "Could not connect to the room server.");
      }
    });

    return () => {
      s.disconnect();
      socketRef.current = null;
      setSocket(null);
    };
  }, [isAuthenticated]);

  const fetchRooms = async () => {
    try {
      const res = await fetch('/api/rooms', {
        headers: { Authorization: `Bearer ${accessTokenRef.current}` }
      });
      if (!res.ok) throw new Error("Could not load rooms.");
      setRooms(await res.json());
    } catch (e) { console.error(e); }
  };

  useEffect(() => {
    if (view === 'lobby') {
      fetchRooms();
      const intv = setInterval(fetchRooms, 3000);
      return () => clearInterval(intv);
    }
  }, [view]);

  useEffect(() => {
    if (!socket || !isAdmin) return;
    
    const handleJoinRequest = (data) => {
      setPendingRequests(prev => [...prev, data]);
    };
    const handlePromoted = () => setIsAdmin(true);

    socket.on('join-request', handleJoinRequest);
    socket.on('admin-promoted', handlePromoted);
    
    return () => {
      socket.off('join-request', handleJoinRequest);
      socket.off('admin-promoted', handlePromoted);
    };
  }, [socket, isAdmin]);

  const handleAdminDecision = (req, approved) => {
    socketRef.current?.emit('admin-decision', { reqSocketId: req.socketId, approved, roomId: req.roomId });
    setPendingRequests(prev => prev.filter(p => p.socketId !== req.socketId));
  };

  const validatePasskey = (pk) => {
    const pkRegex = /^(?=.*[a-z])(?=.*[A-Z])(?=.*\d)(?=.*[^A-Za-z0-9]).{8}$/;
    if (!pkRegex.test(pk)) {
      setPasskeyError("Passkey must be exactly 8 characters containing at least 1 uppercase, 1 lowercase, 1 number, and 1 special character.");
      return false;
    }
    setPasskeyError("");
    return true;
  };

  const handleCreateRoom = async (e) => {
    e.preventDefault();
    if (isCreatingRoomRef.current) return;
    const roomId = createRoomId.trim();
    setCreateRoomError("");
    if (!roomId) {
      setCreateRoomError("Room ID is required.");
      return;
    }
    if (createRoomType === 'private' && !validatePasskey(createPasskey)) return;

    isCreatingRoomRef.current = true;
    setIsCreatingRoom(true);
    try {
      const res = await fetch('/api/room/create', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${accessTokenRef.current}`
        },
        body: JSON.stringify({ id: roomId, type: createRoomType, passkey: createPasskey })
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.success) {
        setCreateRoomError(data.message || "Unable to create room. Please try again.");
        return;
      }
      setShowCreateModal(false);
      fetchRooms();
      setActiveRoomId(roomId);
      handleJoinRoom(roomId, createPasskey);
    } catch {
      setCreateRoomError("Could not reach the server. Check your connection and try again.");
    } finally {
      isCreatingRoomRef.current = false;
      setIsCreatingRoom(false);
    }
  };

  const handleJoinRoom = (roomId, passkey = "") => {
    if (joinRequestRef.current) return;
    setActiveRoomId(roomId);
    setJoinStatus("Requesting access...");
    setIsJoinPending(true);
    joinRequestRef.current = true;
    const request = { roomId, passkey };
    const currentSocket = socketRef.current;
    if (!currentSocket?.connected) {
      pendingJoinRef.current = request;
      currentSocket?.connect();
      return;
    }
    currentSocket.emit('join-room-req', request);
  };

  const handleJoinSubmit = (e) => {
    e.preventDefault();
    handleJoinRoom(joinModalRoom.id, joinPasskey);
  };

  useEffect(() => {
    if (view !== 'workspace' || !activeRoomId) return;

    const serverUrl = import.meta.env.PROD ? window.location.origin : "http://localhost:3000";
    const provider = new SocketIOProvider(serverUrl, `y-${activeRoomId}`, ydoc, {
      autoConnect: true,
      auth: { token: accessTokenRef.current, roomId: activeRoomId }
    });
    providerRef.current = provider;
    // Same rule as the main socket: reconnect with a fresh token after a server-initiated disconnect.
    provider.socket.on('disconnect', (reason) => {
      if (reason !== 'io server disconnect') return;
      refreshAccessToken().then((token) => { provider.socket.auth = { token, roomId: activeRoomId }; provider.socket.connect(); }, forceSignOut);
    });

    // Server overwrites `user` with the authenticated username; this is only the local echo.
    provider.awareness.setLocalStateField("user", { name: username });
    setAwarenessState(provider.awareness);

    const updateUsers = () => {
      const states = Array.from(provider.awareness.getStates().values());
      const usersList = states.filter(s => s.user && s.user.name).map(s => ({ username: s.user.name }));
      const unique = Array.from(new Map(usersList.map(i => [i.username, i])).values());
      setUsers(unique);
    };

    const updateFiles = () => {
      const keys = Array.from(yFiles.keys());
      if (keys.length === 0) {
        ydoc.transact(() => {
          const defaultText = new Y.Text("// Welcome to codemon IDE\n");
          yFiles.set("main.js", defaultText);
        });
      }
      setFilesList(Array.from(yFiles.keys()).sort());
    };

    const updateHistory = () => {
      const hist = yHistory.get(activeFile) || [];
      setFileHistory(hist);
    };

    updateUsers();
    provider.awareness.on("change", updateUsers);
    yFiles.observe(updateFiles);
    yHistory.observe(updateHistory);
    
    setTimeout(() => {
      updateFiles();
      updateHistory();
    }, 500);

    return () => {
      provider.disconnect();
      if (bindingRef.current) bindingRef.current.destroy();
    };
  }, [view, activeRoomId, ydoc, yFiles, yHistory, activeFile, username]);

  const updateActiveLineBlame = (editor, lineNum) => {
    const blameData = yBlame.get(activeFile) || {};
    const info = blameData[lineNum];
    
    if (info) {
      const timeStr = new Date(info.timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
      activeLineDecorationRef.current = editor.deltaDecorations(activeLineDecorationRef.current, [{
        range: new editor.monaco.Range(lineNum, 1, lineNum, 1),
        options: {
          isWholeLine: false,
          after: {
            content: `    // 🧑‍💻 ${info.author} • ${timeStr}`,
            inlineClassName: 'active-blame-flag'
          }
        }
      }]);
    } else {
      activeLineDecorationRef.current = editor.deltaDecorations(activeLineDecorationRef.current, []);
    }
  };

  const handleEditorMount = (editor, monaco) => {
    editorRef.current = editor;
    setEditorInstance(editor);

    // Tell peers when this user is typing or just moving, so labels show only while active.
    // The name itself is stamped by the server from the access token, not sent by us.
    const activity = createActivityTracker((value) =>
      providerRef.current?.awareness.setLocalStateField("activity", value));
    editor.onDidDispose(() => activity.dispose());
    editor.onDidChangeCursorSelection(() => activity.moved());
    
    editor.onDidChangeCursorPosition((e) => {
      const lineNum = e.position.lineNumber;
      updateActiveLineBlame(editor, lineNum);
    });

    editor.onDidChangeModelContent((e) => {
      if (!e.isFlush) {
        activity.typing();
        clearTimeout(typingTimerRef.current);
        typingTimerRef.current = setTimeout(() => {
          const currentHist = yHistory.get(activeFile) || [];
          const snapshot = {
             author: username,
             timestamp: Date.now(),
             summary: `Edited ${e.changes.length} block(s)`
          };
          yHistory.set(activeFile, [snapshot, ...currentHist]);
        }, 5000);

        const currentBlame = yBlame.get(activeFile) || {};
        const newBlame = { ...currentBlame };
        
        e.changes.forEach(change => {
           const start = change.range.startLineNumber;
           const end = change.range.startLineNumber + change.text.split('\n').length - 1;
           for (let i = start; i <= end; i++) {
             newBlame[i] = { author: username, timestamp: Date.now() };
           }
        });
        yBlame.set(activeFile, newBlame);
        
        // Update the active line blame if we just typed
        const pos = editor.getPosition();
        if (pos) updateActiveLineBlame(editor, pos.lineNumber);
      }
    });
  };

  useEffect(() => {
    if (!editorRef.current || !activeFile || !providerRef.current) return;
    
    let yText = yFiles.get(activeFile);
    if (!yText) return; 

    if (bindingRef.current) {
      bindingRef.current.destroy();
    }

    bindingRef.current = new MonacoBinding(
      yText,
      editorRef.current.getModel(),
      new Set([editorRef.current]),
      providerRef.current.awareness
    );

    const pos = editorRef.current.getPosition();
    if (pos) updateActiveLineBlame(editorRef.current, pos.lineNumber);

  }, [activeFile, filesList, yFiles, yBlame]);

  // --- Explorer Actions ---
  const handleCreateSubmit = (e) => {
    e.preventDefault();
    const input = e.target.elements['inline-create-input'].value.trim();
    if (!input) {
      setCreatingInPath(null);
      return;
    }
    const newPath = creatingInPath ? `${creatingInPath}/${input}` : input;
    if (!yFiles.has(newPath)) {
      yFiles.set(newPath, new Y.Text(""));
      yHistory.set(newPath, [{ author: username, timestamp: Date.now(), summary: 'Created file' }]);
      setActiveFile(newPath);
    }
    setCreatingInPath(null);
  };

  const handleDeleteNode = (path, isFolder) => {
    if (isFolder) {
      if (!confirm(`Are you sure you want to delete folder '${path}' and all its contents?`)) return;
      const keysToDelete = Array.from(yFiles.keys()).filter(k => k.startsWith(path + '/'));
      ydoc.transact(() => {
        keysToDelete.forEach(k => {
          yFiles.delete(k);
          yHistory.delete(k);
          yBlame.delete(k);
        });
      });
      if (activeFile.startsWith(path + '/')) {
        const remaining = Array.from(yFiles.keys()).sort();
        setActiveFile(remaining.length > 0 ? remaining[0] : null);
      }
    } else {
      if (!confirm(`Are you sure you want to delete '${path}'?`)) return;
      yFiles.delete(path);
      yHistory.delete(path);
      yBlame.delete(path);
      if (activeFile === path) {
        const remaining = Array.from(yFiles.keys()).sort();
        setActiveFile(remaining.length > 0 ? remaining[0] : null);
      }
    }
  };

  const executeSearch = (e) => {
    e.preventDefault();
    if (!searchQuery.trim()) return;
    
    const results = [];
    const lowerQuery = searchQuery.toLowerCase();
    
    Array.from(yFiles.keys()).forEach(path => {
      const content = yFiles.get(path).toString();
      const lines = content.split('\n');
      lines.forEach((line, index) => {
        if (line.toLowerCase().includes(lowerQuery)) {
          results.push({ path, lineNum: index + 1, snippet: line.trim() });
        }
      });
    });
    setSearchResults(results);
  };

  const handleGithubPush = async (e) => {
    e.preventDefault();
    setGhStatus("Pushing to GitHub...");
    try {
      const filesPayload = Array.from(yFiles.keys()).map(key => ({
        path: key,
        content: yFiles.get(key).toString()
      }));

      const res = await fetch('/api/github/push', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${accessTokenRef.current}`
        },
        body: JSON.stringify({ token: ghToken, repo: ghRepo, commitMessage: ghCommitMsg, files: filesPayload })
      });
      const data = await res.json();
      if (data.success) {
        setGhStatus("Push successful!");
        setTimeout(() => setShowGithubModal(false), 2000);
      } else {
        setGhStatus(`Error: ${data.error}`);
      }
    } catch (err) {
      setGhStatus("Failed to push. Check console.");
    }
  };

  const leaveRoom = () => {
    const wasOrgWorkspace = activeRoomId?.startsWith('org:');
    socketRef.current?.emit('leave-room');
    if (providerRef.current) providerRef.current.disconnect();
    if (bindingRef.current) bindingRef.current.destroy();
    setActiveRoomId(null);
    setPendingRequests([]);
    setIsAdmin(false);
    setActiveRoomLabel("");
    setJoinStatus("");
    setView(wasOrgWorkspace ? 'orgs' : 'lobby');
  };

  if (!authReady) {
    return (
      <main className="h-screen w-full bg-[#09090b] text-zinc-200 flex items-center justify-center">
        <p className="text-sm text-zinc-400">Checking your session...</p>
      </main>
    );
  }

  if (view === 'onboarding') {
    return (
      <main className="h-screen w-full bg-[#09090b] flex flex-col items-center justify-center p-4 select-none relative overflow-hidden">
        <div className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 w-[600px] h-[600px] bg-emerald-500/5 rounded-full blur-[100px] pointer-events-none"></div>
        <div className="w-full max-w-sm surface-card rounded-xl p-6 shadow-2xl z-10">
          <div className="w-12 h-12 mx-auto rounded-xl bg-zinc-800 border border-zinc-700 flex items-center justify-center text-zinc-100 font-bold text-2xl mb-4">m</div>
          <h1 className="text-2xl font-bold text-zinc-100 mb-1 text-center">codemon</h1>
          <p className="text-sm text-zinc-400 mb-6 text-center">Sign in to build and collaborate with your team.</p>

          {authStep === 'credentials' ? (
            <>
              <div className="flex gap-2 mb-6 p-1 bg-zinc-900 rounded-lg">
                <button type="button" onClick={() => {setAuthMode('login');setAuthError("");setAuthMessage("");}} className={`flex-1 py-1.5 text-xs font-semibold rounded-md transition-colors ${authMode === 'login' ? 'bg-zinc-800 text-zinc-100' : 'text-zinc-500 hover:text-zinc-300'}`}>Sign in</button>
                <button type="button" onClick={() => {setAuthMode('register');setAuthError("");setAuthMessage("");}} className={`flex-1 py-1.5 text-xs font-semibold rounded-md transition-colors ${authMode === 'register' ? 'bg-zinc-800 text-zinc-100' : 'text-zinc-500 hover:text-zinc-300'}`}>Create account</button>
              </div>
              <form onSubmit={handleAuthSubmit} className="space-y-4">
                {authMode === 'register' && (
                  <>
                    <div>
                      <label className="block text-[11px] font-medium text-zinc-400 uppercase tracking-wider mb-1.5">Username</label>
                      <input type="text" value={authIdentifier} onChange={e=>setAuthIdentifier(e.target.value)} required minLength={3} maxLength={24} placeholder="alex_dev" className="input-clean w-full px-3.5 py-2.5 rounded-lg text-sm" autoComplete="username" />
                    </div>
                    <div>
                      <label className="block text-[11px] font-medium text-zinc-400 uppercase tracking-wider mb-1.5">Email Address</label>
                      <input type="email" value={email} onChange={e=>setEmail(e.target.value)} required placeholder="you@example.com" className="input-clean w-full px-3.5 py-2.5 rounded-lg text-sm" autoComplete="email" />
                    </div>
                  </>
                )}
                {authMode === 'login' && (
                  <div>
                    <label className="block text-[11px] font-medium text-zinc-400 uppercase tracking-wider mb-1.5">Email or Username</label>
                    <input type="text" value={authIdentifier} onChange={e=>setAuthIdentifier(e.target.value)} required placeholder="you@example.com" className="input-clean w-full px-3.5 py-2.5 rounded-lg text-sm" autoComplete="username" />
                  </div>
                )}
                <div>
                  <label className="block text-[11px] font-medium text-zinc-400 uppercase tracking-wider mb-1.5">Password</label>
                  <input type="password" value={password} onChange={e=>setPassword(e.target.value)} required minLength={8} maxLength={128} placeholder="At least 8 characters" className="input-clean w-full px-3.5 py-2.5 rounded-lg text-sm" autoComplete={authMode === 'register' ? 'new-password' : 'current-password'} />
                </div>
                {authError && <p role="alert" className="text-xs text-rose-400">{authError}</p>}
                {authMessage && <p className="text-xs text-emerald-400">{authMessage}</p>}
                <button type="submit" className="w-full py-2.5 px-4 rounded-lg bg-zinc-100 hover:bg-zinc-200 text-zinc-900 font-bold text-sm transition-colors mt-2">
                  {authMode === 'register' ? 'Create account' : 'Continue'}
                </button>
              </form>
            </>
          ) : (
            <form onSubmit={handleVerifyOtp} className="space-y-4">
              <p className="text-sm text-zinc-400 text-center">Enter the 6-digit code sent to <strong className="text-zinc-200">{pendingOtpEmail}</strong>.</p>
              {authError && <p role="alert" className="text-xs text-rose-400">{authError}</p>}
              {authMessage && <p className="text-xs text-emerald-400">{authMessage}</p>}
              <input type="text" value={otp} onChange={e=>setOtp(e.target.value.replace(/\D/g, '').slice(0, 6))} required pattern="\d{6}" inputMode="numeric" autoComplete="one-time-code" placeholder="6-digit code" className="input-clean w-full px-3.5 py-2.5 rounded-lg text-center text-lg tracking-[0.4em] font-mono" />
              <button type="submit" className="w-full py-2.5 px-4 rounded-lg bg-zinc-100 hover:bg-zinc-200 text-zinc-900 font-bold text-sm transition-colors">Verify and enter workspace</button>
              <div className="flex justify-between text-xs">
                <button type="button" onClick={handleResendOtp} className="text-emerald-400 hover:text-emerald-300">Resend code</button>
                <button type="button" onClick={() => {setAuthStep('credentials');setAuthError("");setAuthMessage("");}} className="text-zinc-400 hover:text-zinc-200">Back to sign in</button>
              </div>
            </form>
          )}
        </div>
      </main>
    );
  }

  if (view === 'orgs') {
    const clearInvite = () => {
      window.history.replaceState(null, "", "/");
      setInviteToken(null);
    };
    return (
      <OrgsView
        getToken={() => accessTokenRef.current}
        username={username}
        inviteToken={inviteToken}
        onInviteConsumed={clearInvite}
        onBack={() => setView('lobby')}
        onOpenWorkspace={(org) => {
          setIsAdmin(org.role !== 'member');
          setActiveRoomLabel(org.name);
          setActiveRoomId(`org:${org.id}`);
          setView('workspace');
        }}
      />
    );
  }

  if (view === 'lobby') {
    return (
      <main className="h-screen w-full bg-[#09090b] text-zinc-200 flex flex-col p-6">
        <header className="flex justify-between items-center mb-8">
          <div className="flex items-center gap-3">
            <div className="w-8 h-8 rounded bg-zinc-800 border border-zinc-700 flex items-center justify-center text-zinc-100 font-bold">m</div>
            <h1 className="text-xl font-bold tracking-tight">codemon Lobby</h1>
          </div>
          <div className="flex items-center gap-4">
            <div className="flex items-center gap-2 text-xs text-zinc-400 font-mono bg-zinc-900 px-3 py-1.5 rounded-full border border-zinc-800">
              <span className="w-1.5 h-1.5 bg-emerald-500 rounded-full"></span>
              {username} {email && <span className="opacity-50">({email})</span>}
            </div>
            <button onClick={() => setView('orgs')} className="px-4 py-2 bg-zinc-800 text-zinc-100 border border-zinc-700 rounded-md font-semibold text-sm hover:bg-zinc-700 transition-colors">Organizations</button>
            <button onClick={() => setShowCreateModal(true)} className="px-4 py-2 bg-zinc-100 text-zinc-900 rounded-md font-semibold text-sm hover:bg-zinc-200 transition-colors shadow-lg">Create Room</button>
            <button onClick={handleLogout} className="text-xs text-zinc-400 hover:text-zinc-100">Sign out</button>
          </div>
        </header>

        {joinStatus && <p role="status" className="mb-4 text-sm text-amber-300">{joinStatus}</p>}
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {rooms.map(r => (
            <div key={r.id} className="surface-card p-5 rounded-xl flex flex-col justify-between hover:border-zinc-600 transition-colors group">
              <div>
                <div className="flex justify-between items-start mb-2">
                  <h3 className="text-lg font-bold truncate group-hover:text-emerald-400 transition-colors">{r.id}</h3>
                  <span className={`text-[10px] px-2 py-1 rounded font-mono uppercase tracking-wider ${r.type==='public' ? 'bg-zinc-800 text-zinc-300' : 'bg-rose-500/10 text-rose-400 border border-rose-500/20'}`}>
                    {r.type}
                  </span>
                </div>
                <p className="text-xs text-zinc-500 mb-4 font-mono">{r.usersCount} users online • {r.type==='public'?'Max 20 limit':'Admin required'}</p>
              </div>
              <button 
                onClick={() => {
                  setJoinStatus("");
                  if (r.type === 'public') handleJoinRoom(r.id);
                  else setJoinModalRoom(r);
                }}
                className="w-full py-2 bg-zinc-800 hover:bg-zinc-700 rounded-lg text-sm font-semibold transition-colors">
                Join Session
              </button>
            </div>
          ))}
          {rooms.length === 0 && (
            <div className="col-span-full flex flex-col items-center justify-center text-zinc-500 py-24 gap-4">
              <svg className="w-12 h-12 opacity-50" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1} d="M19 11H5m14 0a2 2 0 012 2v6a2 2 0 01-2 2H5a2 2 0 01-2-2v-6a2 2 0 012-2m14 0V9a2 2 0 00-2-2M5 11V9a2 2 0 002-2m0 0V5a2 2 0 012-2h6a2 2 0 012 2v2M7 7h10" /></svg>
              <p>No active rooms found. Start your own!</p>
            </div>
          )}
        </div>

        {showCreateModal && (
          <div className="absolute inset-0 modal-overlay z-50 flex items-center justify-center p-4">
            <div className="surface-card p-6 rounded-xl w-full max-w-sm shadow-2xl">
              <h2 className="text-lg font-bold mb-4">Create New Room</h2>
              <form onSubmit={handleCreateRoom} className="space-y-4">
                {createRoomError && <p role="alert" className="text-xs text-rose-400">{createRoomError}</p>}
                <div>
                  <label className="block text-xs text-zinc-400 mb-1">Room ID</label>
                  <input type="text" required value={createRoomId} onChange={e=>setCreateRoomId(e.target.value)} className="input-clean w-full p-2.5 rounded text-sm" placeholder="e.g. hackathon-1" />
                </div>
                <div>
                  <label className="block text-xs text-zinc-400 mb-1">Type</label>
                  <select value={createRoomType} onChange={e=>setCreateRoomType(e.target.value)} className="input-clean w-full p-2.5 rounded text-sm cursor-pointer">
                    <option value="public">Public (Open, max 20)</option>
                    <option value="private">Private (Passkey + Admin)</option>
                  </select>
                </div>
                {createRoomType === 'private' && (
                  <div>
                    <label className="block text-xs text-zinc-400 mb-1">Passkey</label>
                    <input type="text" required value={createPasskey} onChange={e=>setCreatePasskey(e.target.value)} className="input-clean w-full p-2.5 rounded text-sm font-mono" placeholder="e.g. S3cur3!x" />
                    {passkeyError ? (
                      <p className="text-[10px] text-rose-400 mt-1">{passkeyError}</p>
                    ) : (
                      <p className="text-[10px] text-zinc-500 mt-1">Must be exactly 8 chars: 1 upper, 1 lower, 1 number, 1 special.</p>
                    )}
                  </div>
                )}
                <div className="flex justify-end gap-2 mt-4">
                  <button type="button" onClick={()=>{setShowCreateModal(false);setCreateRoomError("");}} className="px-4 py-2 rounded text-sm bg-zinc-800 text-zinc-300">Cancel</button>
                  <button type="submit" disabled={isCreatingRoom} className="px-4 py-2 rounded text-sm bg-zinc-100 text-zinc-900 font-bold disabled:opacity-50 disabled:cursor-not-allowed">{isCreatingRoom ? "Creating..." : "Create"}</button>
                </div>
              </form>
            </div>
          </div>
        )}

        {joinModalRoom && (
          <div className="absolute inset-0 modal-overlay z-50 flex items-center justify-center p-4">
            <div className="surface-card p-6 rounded-xl w-full max-w-sm shadow-2xl relative overflow-hidden">
              <h2 className="text-lg font-bold mb-2">Join {joinModalRoom.id}</h2>
              <p className="text-xs text-zinc-400 mb-4">This is a private room. You need the passkey and Admin approval.</p>
              <form onSubmit={handleJoinSubmit} className="space-y-4">
                <input type="password" required value={joinPasskey} onChange={e=>setJoinPasskey(e.target.value)} className="input-clean w-full p-2.5 rounded text-sm" placeholder="Enter passkey" disabled={isJoinPending} />
                
                {joinStatus && <p role="status" className={`text-xs ${isJoinPending ? 'text-amber-400' : 'text-rose-400'}`}>{joinStatus}</p>}
                
                <div className="flex justify-end gap-2">
                  <button type="button" onClick={()=>{
                    if (isJoinPending) socketRef.current?.emit('cancel-join-request', { roomId: joinModalRoom.id });
                    pendingJoinRef.current = null;
                    joinRequestRef.current = false;
                    setIsJoinPending(false);
                    setJoinModalRoom(null);
                    setJoinStatus("");
                  }} className="px-4 py-2 rounded text-sm bg-zinc-800 text-zinc-300">Cancel</button>
                  <button type="submit" disabled={isJoinPending} className="px-4 py-2 rounded text-sm bg-zinc-100 hover:bg-zinc-200 text-zinc-900 font-bold disabled:opacity-50 disabled:cursor-not-allowed transition-all">
                    {isJoinPending ? 'Request pending...' : 'Request Access'}
                  </button>
                </div>
              </form>
            </div>
          </div>
        )}
      </main>
    );
  }

  const treeData = buildFileTree(filesList);

  return (
    <div className="h-screen w-full bg-[#09090b] text-zinc-200 flex flex-col font-sans select-none overflow-hidden">
      <header className="h-12 border-b border-[#27272a] bg-[#121215] px-4 flex items-center justify-between shrink-0 z-20">
        <div className="flex items-center gap-3">
          <div className="w-6 h-6 rounded bg-zinc-800 border border-zinc-700 flex items-center justify-center font-bold text-xs">m</div>
          <span className="font-bold text-sm tracking-tight">codemon</span>
          <span className="text-zinc-700">/</span>
          <span className="text-xs font-mono text-zinc-400 flex items-center gap-2">
            <span className="w-1.5 h-1.5 rounded-full bg-emerald-500"></span>
            {activeRoomLabel || activeRoomId} {isAdmin && <span className="bg-rose-500/20 text-rose-400 px-1.5 py-0.5 rounded text-[10px] uppercase font-bold tracking-wider">Admin</span>}
          </span>
        </div>
        <div className="flex items-center gap-3">
          <PresenceBar users={users} self={username} />
          <button onClick={() => setShowSearch(!showSearch)} className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors border flex items-center gap-1.5 ${showSearch ? 'bg-zinc-100 text-zinc-900 border-zinc-100' : 'bg-zinc-800 hover:bg-zinc-700 text-zinc-300 border-zinc-700'}`}>
            <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z" /></svg>
            Search
          </button>
          <button onClick={() => setShowHistory(!showHistory)} className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors border flex items-center gap-1.5 ${showHistory ? 'bg-zinc-100 text-zinc-900 border-zinc-100' : 'bg-zinc-800 hover:bg-zinc-700 text-zinc-300 border-zinc-700'}`}>
            <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 8v4l3 3m6-3a9 9 0 11-18 0 9 9 0 0118 0z" /></svg>
            History
          </button>
          <button onClick={() => setShowGithubModal(true)} className="px-3 py-1.5 text-xs font-medium rounded-md bg-zinc-800 hover:bg-zinc-700 text-zinc-300 border border-zinc-700 flex items-center gap-1.5">
            <svg className="w-3.5 h-3.5" fill="currentColor" viewBox="0 0 24 24"><path d="M12 0c-6.626 0-12 5.373-12 12 0 5.302 3.438 9.8 8.207 11.387.599.111.793-.261.793-.577v-2.234c-3.338.726-4.033-1.416-4.033-1.416-.546-1.387-1.333-1.756-1.333-1.756-1.089-.745.083-.729.083-.729 1.205.084 1.839 1.237 1.839 1.237 1.07 1.834 2.807 1.304 3.492.997.107-.775.418-1.305.762-1.604-2.665-.305-5.467-1.334-5.467-5.931 0-1.311.469-2.381 1.236-3.221-.124-.303-.535-1.524.117-3.176 0 0 1.008-.322 3.301 1.23.957-.266 1.983-.399 3.003-.404 1.02.005 2.047.138 3.006.404 2.291-1.552 3.297-1.23 3.297-1.23.653 1.653.242 2.874.118 3.176.77.84 1.235 1.911 1.235 3.221 0 4.609-2.807 5.624-5.479 5.921.43.372.823 1.102.823 2.222v3.293c0 .319.192.694.801.576 4.765-1.589 8.199-6.086 8.199-11.386 0-6.627-5.373-12-12-12z"/></svg>
            Push
          </button>
          <button onClick={leaveRoom} className="px-3 py-1.5 text-xs font-medium rounded-md bg-rose-500/10 hover:bg-rose-500/20 text-rose-400 border border-rose-500/20">Leave</button>
        </div>
      </header>

      {/* Global Search Overlay */}
      {showSearch && (
        <div className="search-overlay">
          <div className="w-full max-w-2xl mx-auto mt-12 surface-card p-4 rounded-xl shadow-2xl border border-zinc-700 flex flex-col max-h-[80vh]">
            <form onSubmit={executeSearch} className="flex gap-2 mb-4 shrink-0">
              <input type="text" autoFocus value={searchQuery} onChange={e=>setSearchQuery(e.target.value)} placeholder="Search codebase..." className="input-clean flex-1 p-3 rounded-lg text-sm bg-[#121215]" />
              <button type="submit" className="px-4 py-3 bg-zinc-100 text-zinc-900 rounded-lg font-bold text-sm hover:bg-zinc-200 transition-colors">Search</button>
              <button type="button" onClick={()=>setShowSearch(false)} className="px-4 py-3 bg-zinc-800 text-zinc-300 rounded-lg text-sm font-semibold hover:bg-zinc-700">Close</button>
            </form>
            <div className="flex-1 overflow-y-auto pr-2 space-y-2">
              {searchResults.length === 0 && searchQuery ? (
                <div className="text-zinc-500 text-sm text-center py-8">No matches found.</div>
              ) : (
                searchResults.map((res, i) => (
                  <div key={i} onClick={() => { setActiveFile(res.path); setShowSearch(false); }} className="p-3 bg-[#121215] border border-[#27272a] rounded-lg cursor-pointer hover:border-emerald-500/50 transition-colors">
                    <div className="flex justify-between items-end mb-1">
                      <span className="text-xs font-mono text-emerald-400">{res.path}</span>
                      <span className="text-[10px] font-mono text-zinc-500">Ln {res.lineNum}</span>
                    </div>
                    <p className="text-sm font-mono text-zinc-300 truncate">{res.snippet}</p>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      )}

      <div className="flex-1 flex overflow-hidden p-2 gap-2 relative z-10">
        <aside className="w-64 surface-panel rounded-lg flex flex-col shrink-0">
          <div className="p-3 border-b border-[#27272a] bg-[#121215] flex justify-between items-center group">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-zinc-400">Explorer</span>
            <div className="flex items-center gap-1 opacity-0 group-hover:opacity-100 transition-opacity">
              <button onClick={() => setCreatingInPath("")} className="explorer-btn" title="New File in Root">
                <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 4v16m8-8H4" /></svg>
              </button>
            </div>
          </div>
          <div className="flex-1 overflow-y-auto p-2">
            {creatingInPath === "" && (
              <form onSubmit={handleCreateSubmit} className="mb-2">
                <input type="text" id="inline-create-input" placeholder="filename.js" className="input-clean w-full px-2 py-1 text-xs rounded border border-emerald-500/30 font-mono" autoFocus onBlur={() => setCreatingInPath(null)} />
              </form>
            )}
            <div className="file-tree-container">
              {Object.values(treeData.children).map(child => (
                <FileTreeNode 
                  key={child.name} 
                  node={child} 
                  level={0} 
                  activeFile={activeFile} 
                  setActiveFile={setActiveFile} 
                  collapsedFolders={collapsedFolders} 
                  toggleFolder={(path) => setCollapsedFolders(prev => ({...prev, [path]: !prev[path]}))} 
                  onCreateNode={setCreatingInPath}
                  onDeleteNode={handleDeleteNode}
                  creatingInPath={creatingInPath}
                  setCreatingInPath={setCreatingInPath}
                  handleCreateSubmit={handleCreateSubmit}
                />
              ))}
            </div>
          </div>
          <div className="p-3 border-t border-[#27272a] bg-[#121215] relative">
             <button 
               onClick={() => setShowUsersDropup(!showUsersDropup)} 
               className="w-full flex items-center justify-between text-[11px] font-semibold uppercase tracking-wider text-zinc-400 hover:text-zinc-200 transition-colors"
             >
               <span>Users ({users.length})</span>
               <svg className={`w-3 h-3 transition-transform ${showUsersDropup ? 'rotate-180' : ''}`} fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M5 15l7-7 7 7" /></svg>
             </button>
             
             {showUsersDropup && (
               <div className="dropup-content flex flex-col gap-1">
                 {users.map((u, i) => (
                   <div key={i} className="flex items-center gap-2 px-2 py-1.5 rounded hover:bg-zinc-800 transition-colors">
                     <span className="w-1.5 h-1.5 rounded-full bg-emerald-500"></span>
                     <span className="text-xs text-zinc-300 font-mono truncate">{u.username}</span>
                     {u.username === username && <span className="text-[9px] uppercase tracking-wider text-zinc-500 ml-auto">you</span>}
                   </div>
                 ))}
               </div>
             )}
          </div>
        </aside>

        <section className="flex-1 surface-panel rounded-lg flex flex-col overflow-hidden relative">
          <div className="h-9 border-b border-[#27272a] px-3 flex items-center justify-between bg-[#18181b]">
            <span className="text-xs font-mono text-zinc-300 bg-[#27272a] px-3 py-1 rounded shadow-sm flex items-center gap-2">
              <svg className="w-3 h-3 text-emerald-400" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M7 21h10a2 2 0 002-2V9.414a1 1 0 00-.293-.707l-5.414-5.414A1 1 0 0012.586 3H7a2 2 0 00-2 2v14a2 2 0 002 2z" /></svg>
              {activeFile}
            </span>
            <span className="text-[10px] uppercase text-emerald-500/80 font-bold tracking-widest animate-pulse">GitLens Blame Active</span>
          </div>
          <div className="flex-1 monaco-editor-frame relative">
            <Editor
              height="100%"
              path={activeFile}
              language={activeFile?.split('.').pop() === 'js' ? 'javascript' : activeFile?.split('.').pop() === 'css' ? 'css' : activeFile?.split('.').pop() === 'html' ? 'html' : 'plaintext'}
              theme="vs-dark"
              onMount={handleEditorMount}
              options={{ 
                fontSize: 13, 
                fontFamily: "'JetBrains Mono', monospace", 
                minimap: { enabled: false }, 
                automaticLayout: true,
              }}
            />
          </div>
        </section>

        {/* History Timeline Sidebar */}
        {showHistory && (
          <aside className="w-64 surface-panel rounded-lg flex flex-col shrink-0 history-panel">
            <div className="p-3 border-b border-[#27272a] bg-[#121215] flex justify-between items-center">
              <span className="text-[11px] font-semibold uppercase tracking-wider text-zinc-400">File Timeline</span>
              <button onClick={() => setShowHistory(false)} className="text-zinc-500 hover:text-zinc-300"><svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" /></svg></button>
            </div>
            <div className="flex-1 overflow-y-auto p-4 flex flex-col gap-2">
              {fileHistory.length === 0 ? (
                <div className="text-xs text-zinc-500 text-center mt-4">No history recorded yet.</div>
              ) : (
                fileHistory.map((hist, idx) => (
                  <div key={idx} className={`history-item ${idx === 0 ? 'commit-latest' : ''}`}>
                    <div className="text-[10px] font-mono text-zinc-500 mb-0.5">{new Date(hist.timestamp).toLocaleTimeString()}</div>
                    <div className="text-xs font-bold text-zinc-300">{hist.author}</div>
                    <div className="text-[11px] text-zinc-400 mt-0.5 bg-[#18181b] p-1.5 rounded border border-zinc-800">{hist.summary}</div>
                  </div>
                ))
              )}
            </div>
          </aside>
        )}
      </div>

      {isAdmin && pendingRequests.length > 0 && (
        <div className="absolute bottom-4 right-4 z-50 flex flex-col gap-2">
          {pendingRequests.map(req => (
            <div key={req.socketId} className="admin-toast bg-zinc-900 border border-zinc-700 p-4 rounded-lg shadow-2xl flex flex-col gap-3 w-72">
              <div className="flex items-center gap-2">
                <span className="w-2 h-2 rounded-full bg-amber-500 animate-pulse"></span>
                <span className="text-sm font-semibold text-zinc-100">Join Request</span>
              </div>
              <p className="text-xs text-zinc-400"><strong className="text-zinc-200">{req.username}</strong> wants to join <span className="font-mono">{req.roomId}</span>.</p>
              <div className="flex gap-2">
                <button onClick={() => handleAdminDecision(req, false)} className="flex-1 py-1.5 bg-zinc-800 hover:bg-zinc-700 rounded text-xs text-zinc-300">Deny</button>
                <button onClick={() => handleAdminDecision(req, true)} className="flex-1 py-1.5 bg-emerald-500/20 hover:bg-emerald-500/30 text-emerald-400 rounded text-xs font-bold border border-emerald-500/30">Approve</button>
              </div>
            </div>
          ))}
        </div>
      )}

      {showGithubModal && (
        <div className="absolute inset-0 modal-overlay z-50 flex items-center justify-center p-4">
          <div className="surface-card p-6 rounded-xl w-full max-w-md shadow-2xl border border-zinc-700">
            <h2 className="text-lg font-bold text-zinc-100 mb-1">Push to GitHub</h2>
            <p className="text-xs text-zinc-400 mb-4">Export your collaborative workspace to a repository.</p>
            <form onSubmit={handleGithubPush} className="space-y-4">
              <div>
                <label className="block text-xs text-zinc-400 mb-1">Personal Access Token (PAT)</label>
                <input type="password" required value={ghToken} onChange={e=>setGhToken(e.target.value)} className="input-clean w-full p-2.5 rounded text-sm" placeholder="ghp_..." />
              </div>
              <div>
                <label className="block text-xs text-zinc-400 mb-1">Repository (owner/repo)</label>
                <input type="text" required value={ghRepo} onChange={e=>setGhRepo(e.target.value)} className="input-clean w-full p-2.5 rounded text-sm" placeholder="username/codemon-project" />
              </div>
              <div>
                <label className="block text-xs text-zinc-400 mb-1">Commit Message</label>
                <input type="text" value={ghCommitMsg} onChange={e=>setGhCommitMsg(e.target.value)} className="input-clean w-full p-2.5 rounded text-sm" placeholder="Update via codemon IDE" />
              </div>
              {ghStatus && <div className="text-xs font-mono text-emerald-400 bg-emerald-400/10 p-2 rounded">{ghStatus}</div>}
              <div className="flex justify-end gap-2 pt-2">
                <button type="button" onClick={() => {setShowGithubModal(false); setGhStatus("");}} className="px-4 py-2 rounded text-sm bg-zinc-800 text-zinc-300">Cancel</button>
                <button type="submit" className="px-4 py-2 rounded text-sm bg-zinc-100 text-zinc-900 font-bold">Push Files</button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}

export default App;