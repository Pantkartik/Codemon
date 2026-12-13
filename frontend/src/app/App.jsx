import { authFetch, claimTabId } from '../features/auth/tabSession.js';
import { authFailureMessage } from '../features/auth/authErrors.js';
import "./App.css";
import Editor from "@monaco-editor/react";
import { MonacoBinding } from "y-monaco";
import { useRef, useMemo, useState, useEffect } from "react";
import * as Y from "yjs";
import { SocketIOProvider } from "y-socket.io";
import { io } from "socket.io-client";
import OrgsView from "../features/orgs/OrgsView";
import AuthScreen from "../features/auth/AuthScreen";
import Landing from "../features/landing/Landing";
import { Banner, Button, Dialog, EmptyState, ErrorBoundary, Field, Icon, Skeleton, ThemeToggle, Toasts, toast, useConfirm, useTheme } from "../ui";
import Explorer from "../features/explorer/Explorer";
import { buildTree } from "../features/explorer/treeModel";
import { countFilesUnder, createFile, createFolder, deleteEntry, kindOf, makeContext, remapPath, renameEntry } from "../features/explorer/fileOps";
import { languageFor } from "../features/explorer/paths";
import PresenceBar from "../features/presence/PresenceBar";
import { passkeyError as checkPasskey, splitRooms, saveActiveRoom, clearActiveRoom, loadActiveRoom } from "../features/rooms/roomModel.js";
import { useRemoteCursorStyles } from "../features/presence/useRemoteCursorStyles";
import { guardAwarenessRelay } from "../features/presence/relayGuard";
import { createCommentsController } from "../features/comments/commentsController";
import { loadCommentColor, recolorAuthor, saveCommentColor } from "../features/comments/commentModel";
import CommentColorPicker from "../features/comments/CommentColorPicker";
import { blameFlagText } from "../features/presence/blameFlag";
import { createActivityTracker } from "../features/presence/activity";
import { createRemoteEditGate } from "../features/presence/remoteEditGate";

const INVITE_PATH = /^\/join\/([\w-]{20,128})$/;

function App() {
  const [view, setView] = useState('onboarding'); 
  const [authReady, setAuthReady] = useState(false);
  // Signed-out visitors see the landing page first; an invite link goes straight to sign-in.
  const [showLanding, setShowLanding] = useState(() => !INVITE_PATH.test(window.location.pathname));
  const [authMode, setAuthMode] = useState('login');
  const [authStep, setAuthStep] = useState('credentials');
  const [authIdentifier, setAuthIdentifier] = useState("");
  const [password, setPassword] = useState("");
  const [otp, setOtp] = useState("");
  const [pendingOtpEmail, setPendingOtpEmail] = useState("");
  const [authError, setAuthError] = useState("");
  const [authBusy, setAuthBusy] = useState(false);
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
  const joiningRoomRef = useRef(null);
  accessTokenRef.current = accessToken;
  
  // Lobby State
  const [rooms, setRooms] = useState([]);
  const [roomsLoaded, setRoomsLoaded] = useState(false);
  const [roomsError, setRoomsError] = useState("");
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
  const [foldersList, setFoldersList] = useState([]);
  const [activeFile, setActiveFile] = useState(null);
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
  const [ghBusy, setGhBusy] = useState(false);
  const theme = useTheme();
  const { confirm, dialog: confirmDialog } = useConfirm();

  const editorRef = useRef(null);
  const bindingRef = useRef(null);
  const providerRef = useRef(null);
  const monacoRef = useRef(null);
  const commentsRef = useRef(null);
  const [commentColor, setCommentColor] = useState(() => loadCommentColor(typeof localStorage === "undefined" ? null : localStorage, ""));
  const activeLineDecorationRef = useRef([]);
  const typingTimerRef = useRef(null);

  // One document per room. A document shared across rooms would carry the previous room's files into the
  // next one and then sync them to its server.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const ydoc = useMemo(() => new Y.Doc(), [activeRoomId]);
  const yFiles = useMemo(() => ydoc.getMap("files"), [ydoc]);
  const yFolders = useMemo(() => ydoc.getMap("folders"), [ydoc]);
  const boundTextRef = useRef(null);
  const yBlame = useMemo(() => ydoc.getMap("blame"), [ydoc]);
  const yHistory = useMemo(() => ydoc.getMap("history"), [ydoc]);
  const [editorInstance, setEditorInstance] = useState(null);
  useRemoteCursorStyles(awarenessState, editorInstance, username);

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
          // A refresh must not drop you out of your room: rejoin it once the socket is up. The server lets the
          // creator straight in and re-checks everyone else, so nothing is trusted from storage but the room ID.
          const savedRoom = loadActiveRoom();
          if (savedRoom) {
            joiningRoomRef.current = savedRoom;
            joinRequestRef.current = true;
            pendingJoinRef.current = { roomId: savedRoom, passkey: "" };
            setActiveRoomId(savedRoom);
            setIsJoinPending(true);
            setJoinStatus("Rejoining your room...");
          }
          completeAuthentication(data);
        } else if (!cancelled && res.status !== 401) {
          setAuthError(authFailureMessage(res.status, data, "Could not restore your session. Please sign in."));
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
    if (authBusy) return;
    setAuthError("");
    setAuthMessage("");
    setAuthBusy(true);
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
      if (!res.ok) throw new Error(authFailureMessage(res.status, data));
      // Email verification disabled on the server: the response already carries a session.
      if (data.accessToken && data.user) return completeAuthentication(data);
      setPendingOtpEmail(data.email);
      setEmail(data.email);
      setAuthStep('otp');
      setOtp("");
      setAuthMessage(data.message || "Enter the verification code sent to your email.");
    } catch (error) {
      setAuthError(error.message || "Could not reach the authentication service.");
    } finally {
      setAuthBusy(false);
    }
  };

  const handleVerifyOtp = async (e) => {
    e.preventDefault();
    setAuthError("");
    setAuthBusy(true);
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
    } finally {
      setAuthBusy(false);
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
      clearActiveRoom();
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
  const forceSignOut = (error) => {
    accessTokenRef.current = null;
    clearActiveRoom();
    setAccessToken(null);
    setView('onboarding');
    // A crashed server is not an expired session: keep its diagnosis (see authFailureMessage).
    setAuthError(error?.serverFault ? error.message : "Your session expired. Please sign in again.");
  };
  const refreshAccessToken = () => {
    refreshInFlight.current ??= (async () => {
      try {
        const res = await authFetch('/api/auth/refresh-token', { method: 'POST' });
        const data = await res.json().catch(() => ({}));
        if (!res.ok || !data.accessToken) {
          const failure = new Error(res.status !== 401 ? authFailureMessage(res.status, data, "Session expired.") : (data.message || "Session expired."));
          failure.serverFault = res.status >= 500 || res.status === 404;
          throw failure;
        }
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
        if (joiningRoomRef.current) saveActiveRoom(joiningRoomRef.current);
        setIsAdmin(res.isAdmin);
        setJoinModalRoom(null);
        setJoinStatus("");
        setView('workspace');
      } else {
        clearActiveRoom();
        setJoinStatus(res.message);
        setActiveRoomId(null);
      }
    });
    // The room's creator took the admin seat back, or the creator deleted the room.
    s.on('admin-demoted', () => setIsAdmin(false));
    s.on('room-closed', () => {
      clearActiveRoom();
      setActiveRoomId(null);
      setIsAdmin(false);
      setPendingRequests([]);
      setJoinStatus("");
      setView('lobby');
      toast.error("This room was deleted by its creator.");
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
      setRoomsError("");
    } catch (e) {
      console.error(e);
      setRoomsError("Could not load rooms. Check your connection and try again.");
    } finally {
      setRoomsLoaded(true);
    }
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
    const problem = checkPasskey(pk);
    setPasskeyError(problem);
    return !problem;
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
    joiningRoomRef.current = roomId;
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

  const handleDeleteRoom = async (room) => {
    const ok = await confirm({
      title: `Delete ${room.id}?`,
      description: "The room and its files are deleted for everyone. This cannot be undone.",
      confirmLabel: "Delete room",
    });
    if (!ok) return;
    try {
      const res = await fetch(`/api/room/${encodeURIComponent(room.id)}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${accessTokenRef.current}` }
      });
      if (!res.ok) throw new Error((await res.json().catch(() => ({}))).message || "Could not delete the room.");
      toast.success(`Deleted ${room.id}.`);
    } catch (error) {
      toast.error(error.message || "Could not delete the room.");
    }
    fetchRooms();
  };

  const handleJoinSubmit = (e) => {
    e.preventDefault();
    const roomId = joinModalRoom.id.trim();
    if (!roomId) { setJoinStatus("Room ID is required."); return; }
    handleJoinRoom(roomId, joinPasskey);
  };

  useEffect(() => {
    if (view !== 'workspace' || !activeRoomId) return;

    const serverUrl = import.meta.env.PROD ? window.location.origin : "http://localhost:3000";
    const provider = new SocketIOProvider(serverUrl, `y-${activeRoomId}`, ydoc, {
      autoConnect: true,
      auth: { token: accessTokenRef.current, roomId: activeRoomId }
    });
    guardAwarenessRelay(provider);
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
      setFilesList(Array.from(yFiles.keys()).sort());
      setFoldersList(Array.from(yFolders.keys()));
    };

    // Seed a first file only once the server state has arrived, and only if the room really is empty.
    // Seeding on every observed change raced with the initial sync and with other clients doing the same.
    const onSync = (synced) => {
      if (synced && yFiles.size === 0 && yFolders.size === 0) {
        ydoc.transact(() => yFiles.set("main.js", new Y.Text("// Welcome to codemon IDE\n")));
      }
      updateFiles();
    };

    updateUsers();
    provider.awareness.on("change", updateUsers);
    yFiles.observe(updateFiles);
    yFolders.observe(updateFiles);
    provider.on("sync", onSync);
    updateFiles();

    return () => {
      provider.awareness.off("change", updateUsers);
      yFiles.unobserve(updateFiles);
      yFolders.unobserve(updateFiles);
      provider.off("sync", onSync);
      provider.disconnect();
      if (bindingRef.current) { bindingRef.current.destroy(); bindingRef.current = null; }
      boundTextRef.current = null;
      setFilesList([]);
      setFoldersList([]);
    };
    // activeFile is deliberately not a dependency: switching files must never tear down the connection.
  }, [view, activeRoomId, ydoc, yFiles, yFolders, username]);

  // Per-file history follows the open file without touching the connection.
  useEffect(() => {
    if (view !== 'workspace') return;
    const updateHistory = () => setFileHistory((activeFile && yHistory.get(activeFile)) || []);
    updateHistory();
    yHistory.observe(updateHistory);
    return () => yHistory.unobserve(updateHistory);
  }, [view, yHistory, activeFile]);

  // Keep a valid file open: pick one when none is open, and move off a file a collaborator deleted or renamed.
  useEffect(() => {
    if (filesList.length === 0) { if (activeFile !== null) setActiveFile(null); return; }
    if (!activeFile || !filesList.includes(activeFile)) setActiveFile(filesList.includes("main.js") ? "main.js" : filesList[0]);
  }, [filesList, activeFile]);

  // Editor listeners are registered once on mount, so they read the current file, room document and user
  // through this ref instead of the values captured when the editor first rendered.
  const live = useRef({});
  useEffect(() => { live.current = { activeFile, yHistory, yBlame, yFiles, username, ydoc, commentColor }; });
  // The comment colour is a per-user setting: load it when we learn who is signed in, and refresh comment labels when the open file changes.
  useEffect(() => { if (username) setCommentColor(loadCommentColor(localStorage, username)); }, [username]);
  useEffect(() => { commentsRef.current?.refresh(); }, [activeFile, ydoc]);
  const changeCommentColor = (color) => {
    setCommentColor(color);
    saveCommentColor(localStorage, username, color);
    recolorAuthor(ydoc, username, color);
  };

  const updateActiveLineBlame = (editor, lineNum) => {
    const { activeFile: file, yBlame: blame } = live.current;
    const blameData = (file && blame?.get(file)) || {};
    const content = blameFlagText(blameData[lineNum], live.current.username);

    if (content) {
      activeLineDecorationRef.current = editor.deltaDecorations(activeLineDecorationRef.current, [{
        range: new monacoRef.current.Range(lineNum, 1, lineNum, 1),
        options: {
          isWholeLine: false,
          after: {
            content,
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
    monacoRef.current = monaco;
    setEditorInstance(editor);
    commentsRef.current?.dispose();
    commentsRef.current = createCommentsController({
      editor,
      monaco,
      ctx: () => ({ ydoc: live.current.ydoc, file: live.current.activeFile, user: live.current.username, color: live.current.commentColor }),
      notify: (message) => toast.error(message),
    });
    editor.onDidDispose(() => { commentsRef.current?.dispose(); commentsRef.current = null; });

    // Tell peers when this user is typing or just moving, so labels show only while active.
    // The name itself is stamped by the server from the access token, not sent by us.
    const activity = createActivityTracker((value) =>
      providerRef.current?.awareness.setLocalStateField("activity", value));
    // A peer's edit also fires Monaco's content and cursor events here; only the local user's own input counts as activity, blame or history.
    const remoteEdit = createRemoteEditGate(live.current.ydoc, () => bindingRef.current);
    editor.onDidDispose(() => { activity.dispose(); remoteEdit.dispose(); });
    editor.onDidChangeCursorSelection(() => { if (!remoteEdit.isRemote()) activity.moved(); });
    
    editor.onDidChangeCursorPosition((e) => {
      const lineNum = e.position.lineNumber;
      updateActiveLineBlame(editor, lineNum);
    });

    editor.onDidChangeModelContent((e) => {
      if (!e.isFlush && !remoteEdit.isRemote()) {
        activity.typing();
        clearTimeout(typingTimerRef.current);
        const edited = live.current.activeFile;
        if (!edited) return;
        typingTimerRef.current = setTimeout(() => {
          const { yHistory: hist, yFiles: files, username: author } = live.current;
          if (!files?.has(edited)) return; // deleted or renamed in the meantime
          const currentHist = hist.get(edited) || [];
          const snapshot = {
             author,
             timestamp: Date.now(),
             summary: `Edited ${e.changes.length} block(s)`
          };
          hist.set(edited, [snapshot, ...currentHist]);
        }, 5000);

        const { yBlame: blame, username: author } = live.current;
        const currentBlame = blame.get(edited) || {};
        const newBlame = { ...currentBlame };
        
        e.changes.forEach(change => {
           const start = change.range.startLineNumber;
           const end = change.range.startLineNumber + change.text.split('\n').length - 1;
           for (let i = start; i <= end; i++) {
             newBlame[i] = { author, timestamp: Date.now() };
           }
        });
        blame.set(edited, newBlame);
        
        // Update the active line blame if we just typed
        const pos = editor.getPosition();
        if (pos) updateActiveLineBlame(editor, pos.lineNumber);
      }
    });
  };

  useEffect(() => {
    if (!editorRef.current || !activeFile || !providerRef.current) return;
    
    const yText = yFiles.get(activeFile);
    if (!yText) return;
    // Structure changes re-run this effect; keep the existing binding (and the caret) when nothing changed.
    if (boundTextRef.current === yText && bindingRef.current) return;

    if (bindingRef.current) {
      bindingRef.current.destroy();
    }
    boundTextRef.current = yText;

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
  // Validation and the shared-document transaction live in fileOps; these wrap them for the UI.
  const fileCtx = useMemo(() => makeContext(ydoc, username), [ydoc, username]);
  const tree = useMemo(() => buildTree(filesList, foldersList), [filesList, foldersList]);
  // Every workspace member can edit; there is no read-only role in a room today (see docs/explorer.md).
  const canEditFiles = true;

  const handleCreate = (mode, parent, name) => {
    const result = mode === "folder" ? createFolder(fileCtx, parent, name) : createFile(fileCtx, parent, name);
    if (result.ok && mode === "file") setActiveFile(result.path);
    return result;
  };

  const handleRename = (path, name) => {
    const result = renameEntry(fileCtx, path, name);
    if (result.ok && result.path !== path) setActiveFile((current) => remapPath(current, path, result.path));
    return result;
  };

  const handleDeleteNode = async (path) => {
    const isFolder = kindOf(fileCtx, path) === "folder";
    const count = isFolder ? countFilesUnder(fileCtx, path) : 1;
    const ok = await confirm({
      title: isFolder ? `Delete folder ${path}?` : `Delete ${path}?`,
      description: isFolder
        ? `${count === 1 ? "1 file" : `${count} files`} inside will be deleted for everyone in this room.`
        : "The file is deleted for everyone in this room.",
      confirmLabel: isFolder ? "Delete folder" : "Delete file",
    });
    if (!ok) return;
    // Others may have removed it while the dialog was open.
    const result = deleteEntry(fileCtx, path);
    if (!result.ok) toast.error(result.error);
    // The "keep a valid file open" effect picks the next file once the structure update arrives.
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
    setGhBusy(true);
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
        toast.success(`Pushed ${filesPayload.length} ${filesPayload.length === 1 ? "file" : "files"} to ${ghRepo}.`);
        setTimeout(() => { setShowGithubModal(false); setGhStatus(""); }, 1200);
      } else {
        setGhStatus(`Error: ${data.error}`);
      }
    } catch {
      setGhStatus("Failed to push. Check your connection and try again.");
    } finally {
      setGhBusy(false);
    }
  };

  const leaveRoom = () => {
    const wasOrgWorkspace = activeRoomId?.startsWith('org:');
    socketRef.current?.emit('leave-room');
    clearActiveRoom();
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
      <main className="ui-page" style={{ placeItems: "center", justifyContent: "center", alignItems: "center" }} role="status" aria-busy="true">
        <div className="ui-brand ui-enter"><span className="ui-brand-mark lg" aria-hidden="true">m</span></div>
        <p style={{ color: "var(--muted)", fontSize: "var(--text-sm)", marginTop: 12 }}>Restoring your session</p>
      </main>
    );
  }

  if (view === 'onboarding' && showLanding) {
    return (
      <Landing
        onSignIn={() => { setAuthMode('login'); setShowLanding(false); window.scrollTo(0, 0); }}
        onGetStarted={() => { setAuthMode('register'); setShowLanding(false); window.scrollTo(0, 0); }}
      />
    );
  }

  if (view === 'onboarding') {
    return (
      <>
        <AuthScreen
          onHome={() => setShowLanding(true)}
          mode={authMode}
          onModeChange={(m) => { setAuthMode(m); setAuthError(""); setAuthMessage(""); }}
          step={authStep}
          identifier={authIdentifier} onIdentifier={setAuthIdentifier}
          email={email} onEmail={setEmail}
          password={password} onPassword={setPassword}
          otp={otp} onOtp={setOtp}
          pendingEmail={pendingOtpEmail}
          error={authError} message={authMessage} busy={authBusy}
          onSubmit={handleAuthSubmit} onVerify={handleVerifyOtp} onResend={handleResendOtp}
          onBack={() => { setAuthStep('credentials'); setAuthError(""); setAuthMessage(""); }}
        />
        <Toasts />
      </>
    );
  }

  if (view === 'orgs') {
    const clearInvite = () => {
      window.history.replaceState(null, "", "/");
      setInviteToken(null);
    };
    return (
      <>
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
        <Toasts />
      </>
    );
  }

  if (view === 'lobby') {
    const closeCreate = () => { setShowCreateModal(false); setCreateRoomError(""); setPasskeyError(""); };
    const closeJoin = () => {
      if (isJoinPending) socketRef.current?.emit('cancel-join-request', { roomId: joinModalRoom.id });
      pendingJoinRef.current = null;
      joinRequestRef.current = false;
      setIsJoinPending(false);
      setJoinModalRoom(null);
      setJoinStatus("");
      setJoinPasskey("");
    };
    const { mine: myRooms, open: publicRooms } = splitRooms(rooms);
    const renderRoomCard = (r, i) => (
      <article key={r.id} className="ui-card ui-room" style={{ "--i": i }}>
        <div>
          <div className="ui-room-head">
            <h3 className="ui-room-name" title={r.id}>{r.id}</h3>
            <span className="ui-badge" data-tone={r.type === 'public' ? undefined : 'danger'}>
              {r.type === 'public' ? 'Public' : <><Icon name="lock" size={11} />Private</>}
            </span>
          </div>
          <p className="ui-room-meta">
            <span className="ui-dot" />
            {r.usersCount} {r.usersCount === 1 ? 'person' : 'people'} online
            <span aria-hidden="true">·</span>
            {r.mine ? 'Created by you' : `By ${r.ownerName}`}
          </p>
        </div>
        <div className="ui-appbar-group" style={{ width: '100%' }}>
          <Button block onClick={() => {
            setJoinStatus("");
            // The creator never needs the passkey or anyone's approval.
            if (r.type === 'public' || r.mine) handleJoinRoom(r.id);
            else setJoinModalRoom(r);
          }}>{r.mine ? 'Open room' : 'Join session'}</Button>
          {r.mine && <Button variant="ghost" size="icon" aria-label={`Delete ${r.id}`} onClick={() => handleDeleteRoom(r)}><Icon name="trash" /></Button>}
        </div>
      </article>
    );
    return (
      <main className="ui-page">
        <header className="ui-appbar">
          <div className="ui-appbar-group">
            <span className="ui-brand"><span className="ui-brand-mark" aria-hidden="true">m</span>codemon</span>
          </div>
          <div className="ui-appbar-group">
            <span className="ui-chip ui-hide-sm" title={email || username}><span className="ui-dot" /><span>{username}</span></span>
            <ThemeToggle />
            <Button icon="logout" variant="ghost" onClick={handleLogout}><span className="ui-hide-sm">Sign out</span></Button>
          </div>
        </header>

        <div className="ui-page-body">
          <div className="ui-page-head">
            <div>
              <h1 className="ui-page-title">Rooms</h1>
              <p className="ui-page-sub">Open a live session or start your own. Rooms update every few seconds.</p>
            </div>
            <div className="ui-appbar-group">
              <Button icon="building" onClick={() => setView('orgs')}>Organizations</Button>
              <Button variant="primary" icon="plus" onClick={() => setShowCreateModal(true)}>Create room</Button>
            </div>
          </div>

          {joinStatus && !joinModalRoom && <Banner tone="warning" className="ui-mb">{joinStatus}</Banner>}
          {roomsError && <Banner tone="danger" className="ui-mb" action={<Button size="sm" onClick={fetchRooms}>Retry</Button>}>{roomsError}</Banner>}

          {!roomsLoaded && !roomsError ? (
            <div className="ui-room-grid" role="status" aria-busy="true">
              <span className="ui-sr-only">Loading rooms</span>
              {[0, 1, 2].map((i) => (
                <div key={i} className="ui-card ui-room" style={{ gap: 16 }}>
                  <Skeleton width="55%" height={18} /><Skeleton width="35%" height={12} /><Skeleton height={36} style={{ borderRadius: 8 }} />
                </div>
              ))}
            </div>
          ) : (
            <>
              <section aria-labelledby="my-rooms-title" className="ui-mb">
                <h2 id="my-rooms-title" className="ui-section-title">My rooms</h2>
                {myRooms.length === 0 ? (
                  <div className="ui-card">
                    <EmptyState icon="users" title="You have not created a room yet" action={<Button variant="primary" icon="plus" onClick={() => setShowCreateModal(true)}>Create a room</Button>}>
                      Rooms you create appear here and stay yours, even after you refresh or leave.
                    </EmptyState>
                  </div>
                ) : (
                  <div className="ui-room-grid ui-stagger">{myRooms.map((r, i) => renderRoomCard(r, i))}</div>
                )}
              </section>

              <section aria-labelledby="public-rooms-title">
                <div className="ui-page-head" style={{ marginBottom: 'var(--s-3)' }}>
                  <h2 id="public-rooms-title" className="ui-section-title" style={{ margin: 0 }}>Public rooms</h2>
                  <Button size="sm" icon="lock" onClick={() => { setJoinStatus(""); setJoinPasskey(""); setJoinModalRoom({ id: "", type: 'private', manual: true }); }}>Join a private room</Button>
                </div>
                {publicRooms.length === 0 ? (
                  <div className="ui-card">
                    <EmptyState icon="users" title="No public rooms right now">
                      Public rooms created by other people show up here.
                    </EmptyState>
                  </div>
                ) : (
                  <div className="ui-room-grid ui-stagger">{publicRooms.map((r, i) => renderRoomCard(r, i))}</div>
                )}
              </section>
            </>
          )}
        </div>

        <Dialog
          open={showCreateModal}
          onClose={closeCreate}
          busy={isCreatingRoom}
          title="Create a room"
          description="Public rooms are open to anyone signed in. Private rooms need a passkey and your approval."
        >
          <form onSubmit={handleCreateRoom} noValidate>
            {createRoomError && <Banner tone="danger" className="ui-mb">{createRoomError}</Banner>}
            <Field label="Room ID" value={createRoomId} onChange={(e) => setCreateRoomId(e.target.value)} placeholder="e.g. hackathon-1" autoFocus autoComplete="off" />
            <Field label="Access" as="select" value={createRoomType} onChange={(e) => setCreateRoomType(e.target.value)}>
              <option value="public">Public (open, up to 20 people)</option>
              <option value="private">Private (passkey and admin approval)</option>
            </Field>
            {createRoomType === 'private' && (
              <Field label="Passkey" inputClassName="font-mono" value={createPasskey} onChange={(e) => setCreatePasskey(e.target.value)} placeholder="Any 8 characters" maxLength={64} autoComplete="off"
                error={passkeyError || undefined} hint="Exactly 8 characters, your choice. Each passkey can be used by one room only." />
            )}
            <div className="ui-dialog-actions">
              <Button variant="ghost" onClick={closeCreate} disabled={isCreatingRoom}>Cancel</Button>
              <Button type="submit" variant="primary" loading={isCreatingRoom}>{isCreatingRoom ? "Creating" : "Create room"}</Button>
            </div>
          </form>
        </Dialog>

        <Dialog
          open={Boolean(joinModalRoom)}
          onClose={closeJoin}
          title={joinModalRoom?.manual ? "Join a private room" : `Join ${joinModalRoom?.id ?? ""}`}
          description="Enter the passkey, then wait for the room's admin to approve you."
        >
          <form onSubmit={handleJoinSubmit}>
            {joinModalRoom?.manual && (
              <Field label="Room ID" value={joinModalRoom.id} onChange={(e) => setJoinModalRoom((m) => ({ ...m, id: e.target.value }))} disabled={isJoinPending} autoFocus autoComplete="off" />
            )}
            <Field label="Passkey" type="password" required value={joinPasskey} onChange={(e) => setJoinPasskey(e.target.value)} disabled={isJoinPending} autoFocus={!joinModalRoom?.manual} autoComplete="off" />
            {joinStatus && <Banner tone={isJoinPending ? "warning" : "danger"} className="ui-mb">{joinStatus}</Banner>}
            <div className="ui-dialog-actions">
              <Button variant="ghost" onClick={closeJoin}>Cancel</Button>
              <Button type="submit" variant="primary" loading={isJoinPending}>{isJoinPending ? "Waiting for approval" : "Request access"}</Button>
            </div>
          </form>
        </Dialog>
        <Toasts />
      </main>
    );
  }

  return (
    <div className="ws">
      <header className="ui-appbar">
        <div className="ui-appbar-group">
          <span className="ui-brand"><span className="ui-brand-mark" aria-hidden="true">m</span><span className="ui-hide-sm">codemon</span></span>
          <span className="ui-crumb" aria-hidden="true">/</span>
          <span className="ui-chip" title={activeRoomLabel || activeRoomId}><span className="ui-dot" /><span>{activeRoomLabel || activeRoomId}</span></span>
          {isAdmin && <span className="ui-badge" data-tone="danger">Admin</span>}
        </div>
        <div className="ui-appbar-group">
          <PresenceBar users={users} self={username} />
          <Button size="sm" icon="search" aria-pressed={showSearch} variant={showSearch ? "primary" : "default"} onClick={() => setShowSearch(!showSearch)}><span className="ui-hide-sm">Search</span></Button>
          <Button size="sm" icon="history" aria-pressed={showHistory} variant={showHistory ? "primary" : "default"} onClick={() => setShowHistory(!showHistory)}><span className="ui-hide-sm">History</span></Button>
          <Button size="sm" icon="github" onClick={() => setShowGithubModal(true)}><span className="ui-hide-sm">Push</span></Button>
          <CommentColorPicker color={commentColor} onChange={changeCommentColor} />
          <ThemeToggle />
          <Button size="sm" variant="danger" icon="logout" onClick={leaveRoom}><span className="ui-hide-sm">Leave</span></Button>
        </div>
      </header>

      {showSearch && (
        <div className="search-overlay" onClick={(e) => { if (e.target === e.currentTarget) setShowSearch(false); }} onKeyDown={(e) => { if (e.key === 'Escape') setShowSearch(false); }}>
          <div className="search-panel" role="dialog" aria-label="Search files">
            <form onSubmit={executeSearch} className="org-row">
              <input type="search" autoFocus value={searchQuery} onChange={e => setSearchQuery(e.target.value)} placeholder="Search across files" aria-label="Search across files" className="ui-input" />
              <Button type="submit" variant="primary">Search</Button>
              <Button variant="ghost" size="icon" aria-label="Close search" onClick={() => setShowSearch(false)}><Icon name="x" /></Button>
            </form>
            <div className="search-results">
              {searchResults.length === 0 && searchQuery ? (
                <EmptyState icon="search" title="No matches">Nothing in this workspace contains that text. Press Search to run it again after edits.</EmptyState>
              ) : (
                searchResults.map((res, i) => (
                  <button key={`${res.path}:${res.lineNum}:${i}`} className="search-hit" onClick={() => { setActiveFile(res.path); setShowSearch(false); }}>
                    <span className="search-hit-line">Ln {res.lineNum}</span>
                    <span className="search-hit-path">{res.path}</span>
                    <p className="search-hit-snippet">{res.snippet}</p>
                  </button>
                ))
              )}
            </div>
          </div>
        </div>
      )}

      <div className="ws-body">
        <aside className="ws-panel ws-side" aria-label="Explorer">
          <ErrorBoundary label="The explorer" resetKeys={[activeRoomId, filesList.length, foldersList.length]}>
            <Explorer
              roomId={activeRoomId}
              tree={tree}
              activeFile={activeFile}
              canEdit={canEditFiles}
              onOpenFile={setActiveFile}
              onCreate={handleCreate}
              onRename={handleRename}
              onDelete={handleDeleteNode}
            />
          </ErrorBoundary>
          <div style={{ position: "relative", borderTop: "1px solid var(--line)" }}>
            <button
              onClick={() => setShowUsersDropup(!showUsersDropup)}
              aria-expanded={showUsersDropup}
              className="ui-btn ui-btn-ghost"
              style={{ width: "100%", justifyContent: "space-between", borderRadius: 0, minHeight: 40 }}
            >
              <span className="ws-panel-title" style={{ color: "inherit" }}>People ({users.length})</span>
              <Icon name="chevron" className="tree-chevron" data-collapsed={!showUsersDropup ? "false" : "true"} style={{ transform: showUsersDropup ? "rotate(0deg)" : "rotate(180deg)" }} />
            </button>
            {showUsersDropup && (
              <div className="ui-menu users-pop">
                {users.map((u) => (
                  <div key={u.username} className="user-row">
                    <span className="ui-dot" />
                    <span className="font-mono" style={{ overflow: "hidden", textOverflow: "ellipsis" }}>{u.username}</span>
                    {u.username === username && <span className="ui-badge" style={{ marginLeft: "auto" }}>You</span>}
                  </div>
                ))}
              </div>
            )}
          </div>
        </aside>

        <section className="ws-panel ws-main" aria-label="Editor">
          <div className="ws-panel-head">
            <span className="ws-tab"><Icon name="file" />{activeFile || "No file open"}</span>
            <span className="ws-sync" title="Edits sync live and each line shows who last changed it"><span className="ui-dot" />Live</span>
          </div>
          <div className="ws-editor monaco-editor-frame">
            <Editor
              height="100%"
              path={activeFile ?? undefined}
              language={languageFor(activeFile)}
              theme={theme === "light" ? "vs" : "vs-dark"}
              loading={<div className="ws-loading" role="status">Loading editor</div>}
              onMount={handleEditorMount}
              options={{
                fontSize: 13,
                fontFamily: "'JetBrains Mono', monospace",
                minimap: { enabled: false },
                automaticLayout: true,
                readOnly: !activeFile,
              }}
            />
          </div>
        </section>

        {showHistory && (
          <aside className="ws-panel history-panel ws-history" aria-label="File timeline">
            <div className="ws-panel-head">
              <span className="ws-panel-title">File timeline</span>
              <button onClick={() => setShowHistory(false)} className="explorer-btn" aria-label="Close timeline"><Icon name="x" /></button>
            </div>
            <div className="history-list">
              {fileHistory.length === 0 ? (
                <EmptyState icon="history" title="No history yet">Changes to this file will appear here as people edit.</EmptyState>
              ) : (
                fileHistory.map((hist, idx) => (
                  <div key={idx} className={`history-item ${idx === 0 ? 'commit-latest' : ''}`}>
                    <div className="history-time">{new Date(hist.timestamp).toLocaleTimeString()}</div>
                    <div className="history-author">{hist.author}</div>
                    <div className="history-summary">{hist.summary}</div>
                  </div>
                ))
              )}
            </div>
          </aside>
        )}
      </div>

      {isAdmin && pendingRequests.length > 0 && (
        <div className="requests" role="region" aria-label="Join requests">
          {pendingRequests.map(req => (
            <div key={req.socketId} className="request-card">
              <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 6 }}>
                <span className="ui-dot" data-tone="warning" />
                <strong style={{ fontSize: "var(--text-sm)" }}>Join request</strong>
              </div>
              <p style={{ margin: "0 0 12px", color: "var(--muted)", fontSize: "var(--text-xs)" }}><strong style={{ color: "var(--text)" }}>{req.username}</strong> wants to join <span className="font-mono">{req.roomId}</span>.</p>
              <div className="org-row">
                <Button block size="sm" onClick={() => handleAdminDecision(req, false)}>Deny</Button>
                <Button block size="sm" variant="accent" onClick={() => handleAdminDecision(req, true)}>Approve</Button>
              </div>
            </div>
          ))}
        </div>
      )}

      <Dialog
        open={showGithubModal}
        onClose={() => { setShowGithubModal(false); setGhStatus(""); }}
        busy={ghBusy}
        title="Push to GitHub"
        description="Export this workspace to a repository. Your token is sent once to push and is not stored."
      >
        <form onSubmit={handleGithubPush}>
          <Field label="Personal access token" type="password" required value={ghToken} onChange={e => setGhToken(e.target.value)} placeholder="ghp_..." autoComplete="off" />
          <Field label="Repository (owner/repo)" required value={ghRepo} onChange={e => setGhRepo(e.target.value)} placeholder="username/codemon-project" autoComplete="off" />
          <Field label="Commit message" value={ghCommitMsg} onChange={e => setGhCommitMsg(e.target.value)} placeholder="Update via codemon" />
          {ghStatus && <Banner tone={ghStatus.startsWith("Error") || ghStatus.startsWith("Failed") ? "danger" : ghStatus === "Push successful!" ? "success" : "info"} className="ui-mb">{ghStatus}</Banner>}
          <div className="ui-dialog-actions">
            <Button variant="ghost" onClick={() => { setShowGithubModal(false); setGhStatus(""); }} disabled={ghBusy}>Close</Button>
            <Button type="submit" variant="primary" icon="upload" loading={ghBusy}>{ghBusy ? "Pushing" : "Push files"}</Button>
          </div>
        </form>
      </Dialog>
      {confirmDialog}
      <Toasts />
    </div>
  );
}

export default App;
