import React, { useState, useEffect, useRef } from "react";
import {
  Users,
  Focus,
  Clock,
  Plus,
  LogOut,
  Send,
  ChevronLeft,
  Mic,
  MicOff,
  Video as VideoIcon,
  VideoOff,
  Trash2,
  Copy,
  Monitor,
  Maximize2,
  Minimize2,
  X,
  ChevronDown,
  ChevronUp,
} from "lucide-react";
import Peer from "simple-peer";
import "./App.css";

const API_URL = (
  import.meta.env.VITE_API_URL || "http://localhost:5000"
).replace(/\/$/, "");
const WS_URL = (
  import.meta.env.VITE_WS_URL || API_URL.replace(/^http/i, "ws")
).replace(/\/$/, "");

// Helper component for rendering peer video streams
const VideoElement = ({ stream, name }) => {
  const ref = useRef();
  useEffect(() => {
    if (ref.current && stream) {
      ref.current.srcObject = stream;
    }
  }, [stream]);

  return (
    <div className="video-cell">
      {stream ? (
        <video playsInline autoPlay ref={ref} />
      ) : (
        <div className="video-placeholder">
          <span>Connecting...</span>
        </div>
      )}
      <span className="video-name">{name || "Student"}</span>
    </div>
  );
};

function App() {
  const [authToken, setAuthToken] = useState(sessionStorage.getItem("authToken"));
  const [user, setUser] = useState(() => {
    const stored = sessionStorage.getItem("user");
    return stored ? JSON.parse(stored) : null;
  });

  const [rooms, setRooms] = useState([]);
  const [selectedRoom, setSelectedRoom] = useState(() => {
    return sessionStorage.getItem("selectedRoom") || null;
  });
  const [messages, setMessages] = useState([]);
  const [newMessage, setNewMessage] = useState("");
  const [roomMembers, setRoomMembers] = useState([]);

  const [pomodoroState, setPomodoroState] = useState({
    isRunning: false,
    timeLeft: 1500,
    isBreak: false,
  });
  const [customTimeInput, setCustomTimeInput] = useState("25");
  const [focusMode, setFocusMode] = useState(false);
  const [showCreateModal, setShowCreateModal] = useState(false);
  const [newRoomName, setNewRoomName] = useState("");
  const [isRoomReady, setIsRoomReady] = useState(false);
  const [joinCodeInput, setJoinCodeInput] = useState("");
  const [joinCodeError, setJoinCodeError] = useState("");
  const [inviteCopyFeedback, setInviteCopyFeedback] = useState("");

  const ws = useRef(null);
  const hasAuthedRef = useRef(false);
  const pendingRoomJoinRef = useRef(null);
  const userRef = useRef(user);
  const localStreamRef = useRef(null);
  const roomMembersRef = useRef([]);

  // WebRTC States
  const [peers, setPeers] = useState([]);
  const [localStream, setLocalStream] = useState(null);
  const [localScreenStream, setLocalScreenStream] = useState(null);
  const localScreenStreamRef = useRef(null);
  const [micEnabled, setMicEnabled] = useState(false);
  const [cameraEnabled, setCameraEnabled] = useState(false);
  const [screenSharing, setScreenSharing] = useState(false);
  const peersRef = useRef([]);
  const userVideoRef = useRef(null);

  useEffect(() => {
    userRef.current = user;
  }, [user]);

  useEffect(() => {
    localStreamRef.current = localStream;
  }, [localStream]);

  useEffect(() => {
    localScreenStreamRef.current = localScreenStream;
  }, [localScreenStream]);

  useEffect(() => {
    roomMembersRef.current = roomMembers;
  }, [roomMembers]);

  useEffect(() => {
    if (userVideoRef.current && localStream) {
      userVideoRef.current.srcObject = localStream;
    }
  }, [localStream, selectedRoom, isRoomReady]);

  const registerPeerEvents = (peerObj) => {
    const { peer, peerID } = peerObj;
    
    peer.on("stream", (stream) => {
      setPeers((prevPeers) => {
        return prevPeers.map((p) => {
          if (p.peerID === peerID) {
            if (!p.stream) {
              return { ...p, stream };
            } else if (p.stream.id !== stream.id) {
              // Set up track ended listeners for screen stream
              const screenTrack = stream.getVideoTracks()[0];
              if (screenTrack) {
                const handleEnded = () => {
                  setPeers((currentPeers) =>
                    currentPeers.map((currP) =>
                      currP.peerID === peerID ? { ...currP, screenStream: null } : currP
                    )
                  );
                };
                screenTrack.addEventListener("ended", handleEnded);
                screenTrack.addEventListener("mute", handleEnded);
              }
              return { ...p, screenStream: stream };
            }
          }
          return p;
        });
      });
    });
  };

  // Get or request a specific media track (audio or video)
  const getMediaTrack = async (kind) => {
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      alert("Media devices are not supported in this browser context (HTTPS or localhost is required).");
      return null;
    }

    let stream = localStreamRef.current;
    
    // Check if we already have a track of this kind
    let track = stream ? (kind === "audio" ? stream.getAudioTracks()[0] : stream.getVideoTracks()[0]) : null;
    if (track) {
      return track;
    }

    // Request the device
    try {
      const constraints = { [kind]: true };
      const tempStream = await navigator.mediaDevices.getUserMedia(constraints);
      const newTrack = kind === "audio" ? tempStream.getAudioTracks()[0] : tempStream.getVideoTracks()[0];
      
      if (newTrack) {
        if (!stream) {
          stream = new MediaStream();
        }
        
        stream.addTrack(newTrack);
        
        // Create a new MediaStream container containing all current tracks to trigger React updates
        const updatedStream = new MediaStream(stream.getTracks());
        setLocalStream(updatedStream);
        localStreamRef.current = updatedStream;
        
        if (userVideoRef.current) {
          userVideoRef.current.srcObject = updatedStream;
        }
        
        // Add track to all active peers
        peersRef.current.forEach(({ peer }) => {
          try {
            peer.addTrack(newTrack, updatedStream);
          } catch (error) {
            console.warn("Failed to add track to peer:", error);
          }
        });
        
        return newTrack;
      }
    } catch (err) {
      console.warn(`Failed to acquire ${kind} track:`, err);
      alert(`Could not access your ${kind === "audio" ? "microphone" : "camera"}. Please verify permissions and device connections.`);
    }
    return null;
  };

  const ensureLocalStream = async (autoEnable = false) => {
    if (localStreamRef.current) {
      return localStreamRef.current;
    }

    // Try to get audio and video tracks
    const audioTrack = await getMediaTrack("audio");
    const videoTrack = await getMediaTrack("video");

    if (autoEnable) {
      if (audioTrack) {
        audioTrack.enabled = true;
        setMicEnabled(true);
      }
      if (videoTrack) {
        videoTrack.enabled = true;
        setCameraEnabled(true);
      }
    } else {
      if (audioTrack) {
        audioTrack.enabled = false;
        setMicEnabled(false);
      }
      if (videoTrack) {
        videoTrack.enabled = false;
        setCameraEnabled(false);
      }
    }

    return localStreamRef.current;
  };

  // Keep media off when joining; user can opt in via controls.
  const initWebRTC = () => {
    // Rely on ensureLocalStream to set initial state
  };

  const sendJoinRoom = (roomId) => {
    if (!roomId) return;
    pendingRoomJoinRef.current = roomId;

    if (ws.current?.readyState === WebSocket.OPEN && hasAuthedRef.current) {
      ws.current.send(JSON.stringify({ type: "join_room", roomId }));
      pendingRoomJoinRef.current = null;
    }
  };

  // Toggle Media
  const toggleMic = async () => {
    const shouldEnable = !micEnabled;
    const track = await getMediaTrack("audio");
    if (track) {
      track.enabled = shouldEnable;
      setMicEnabled(shouldEnable);
    }
  };
  const toggleCamera = async () => {
    const shouldEnable = !cameraEnabled;
    const track = await getMediaTrack("video");
    if (track) {
      track.enabled = shouldEnable;
      setCameraEnabled(shouldEnable);
    }
  };

  const startScreenShare = async () => {
    try {
      if (!navigator.mediaDevices || !navigator.mediaDevices.getDisplayMedia) {
        alert("Screen sharing is not supported in this browser context (HTTPS or localhost is required).");
        return;
      }
      const screenStream = await navigator.mediaDevices.getDisplayMedia({ video: true });
      const screenTrack = screenStream.getVideoTracks()[0];
      
      screenTrack.onended = () => {
        stopScreenShare();
      };
      
      setLocalScreenStream(screenStream);
      
      // Add screen share stream to all current peers
      peersRef.current.forEach(({ peer }) => {
        try {
          peer.addStream(screenStream);
        } catch (err) {
          console.warn("Failed to add stream to peer:", err);
        }
      });
      
      setScreenSharing(true);
    } catch (err) {
      console.error("Failed to start screen share:", err);
    }
  };

  const stopScreenShare = async () => {
    try {
      const screenStream = localScreenStreamRef.current;
      if (screenStream) {
        peersRef.current.forEach(({ peer }) => {
          try {
            peer.removeStream(screenStream);
          } catch (err) {
            console.warn("Failed to remove stream from peer:", err);
          }
        });
        screenStream.getTracks().forEach((track) => track.stop());
      }
      setLocalScreenStream(null);
      setScreenSharing(false);
    } catch (err) {
      console.error("Failed to stop screen share:", err);
    }
  };

  function createPeer(userToSignal, callerID, stream) {
    const peer = new Peer({
      initiator: true,
      trickle: false,
      ...(stream ? { stream } : {}),
    });

    if (localScreenStreamRef.current) {
      try {
        peer.addStream(localScreenStreamRef.current);
      } catch (err) {
        console.warn("Failed to add screen stream to new peer:", err);
      }
    }

    peer.on("signal", (signal) => {
      if (ws.current?.readyState === WebSocket.OPEN) {
        ws.current.send(
          JSON.stringify({
            type: "webrtc_signal",
            targetId: userToSignal,
            signal: signal,
          }),
        );
      }
    });
    return peer;
  }

  function addPeer(incomingSignal, callerID, stream) {
    const peer = new Peer({
      initiator: false,
      trickle: false,
      ...(stream ? { stream } : {}),
    });

    if (localScreenStreamRef.current) {
      try {
        peer.addStream(localScreenStreamRef.current);
      } catch (err) {
        console.warn("Failed to add screen stream to new peer:", err);
      }
    }

    peer.on("signal", (signal) => {
      if (ws.current?.readyState === WebSocket.OPEN) {
        ws.current.send(
          JSON.stringify({
            type: "webrtc_signal",
            targetId: callerID,
            signal: signal,
          }),
        );
      }
    });
    peer.signal(incomingSignal);
    return peer;
  }

  useEffect(() => {
    if (!authToken) return;

    ws.current = new WebSocket(WS_URL);
    hasAuthedRef.current = false;

    ws.current.onopen = () => {
      ws.current.send(JSON.stringify({ type: "auth", token: authToken }));
    };

    ws.current.onmessage = (event) => {
      const message = JSON.parse(event.data);

      switch (message.type) {
        case "auth_success":
          hasAuthedRef.current = true;
          setUser(message.user);
          if (pendingRoomJoinRef.current) {
            ws.current.send(
              JSON.stringify({
                type: "join_room",
                roomId: pendingRoomJoinRef.current,
              }),
            );
            pendingRoomJoinRef.current = null;
          } else {
            const storedRoom = sessionStorage.getItem("selectedRoom");
            if (storedRoom) {
              setSelectedRoom(storedRoom);
              ws.current.send(
                JSON.stringify({
                  type: "join_room",
                  roomId: storedRoom,
                }),
              );
            }
          }
          break;
        case "chat_message":
          setMessages((prev) => [...prev, message.message]);
          break;
        case "user_joined":
          setRoomMembers(message.members);
          setMessages((prev) => [
            ...prev,
            {
              id: "system-" + Date.now(),
              username: "System",
              text: `${message.member.username} joined the session.`,
              timestamp: new Date().toISOString(),
              isSystem: true,
            },
          ]);
          break;
        case "user_left":
          setRoomMembers(message.members);
          // Remove disconnected peer
          const peerObj = peersRef.current.find(
            (p) => p.peerID === message.userId,
          );
          if (peerObj) peerObj.peer.destroy();
          const newPeers = peersRef.current.filter(
            (p) => p.peerID !== message.userId,
          );
          peersRef.current = newPeers;
          setPeers(newPeers);

          setMessages((prev) => [
            ...prev,
            {
              id: "system-" + Date.now(),
              username: "System",
              text: `A user has left the session.`,
              timestamp: new Date().toISOString(),
              isSystem: true,
            },
          ]);
          break;
        case "pomodoro_update":
          setPomodoroState(message.pomodoroState);
          break;
        case "pomodoro_tick":
          setPomodoroState((prev) => ({
            ...prev,
            timeLeft: message.timeLeft,
            isRunning:
              message.isRunning !== undefined
                ? message.isRunning
                : prev.isRunning,
          }));
          break;
        case "pomodoro_stop":
          setPomodoroState((prev) => ({ ...prev, isRunning: false }));
          break;
        case "focus_mode_toggled":
          setFocusMode(message.focusMode);
          break;
        case "room_state":
          setMessages(message.messages);
          setRoomMembers(message.members);
          setPomodoroState(message.pomodoroState);
          setIsRoomReady(true);

          // Connect to existing members
          const membersToCall = message.members.filter(
            (m) => m.id !== userRef.current?.id,
          );
          const initialPeers = [];
          membersToCall.forEach((m) => {
            const peer = createPeer(
              m.id,
              userRef.current?.id,
              localStreamRef.current,
            );
            const peerObj = { peerID: m.id, peer, username: m.username };
            registerPeerEvents(peerObj);
            peersRef.current.push(peerObj);
            initialPeers.push(peerObj);
          });
          setPeers(initialPeers);
          break;

        case "webrtc_signal":
          // We received a signal from someone else
          const item = peersRef.current.find(
            (p) => p.peerID === message.callerId,
          );
          if (item) {
            // They sent an answer or ICE candidate
            item.peer.signal(message.signal);
          } else {
            // We received an offer from a new caller
            const newUsername =
              roomMembersRef.current.find((m) => m.id === message.callerId)
                ?.username || "Student";
            const peer = addPeer(
              message.signal,
              message.callerId,
              localStreamRef.current,
            );
            const peerObj = {
              peerID: message.callerId,
              peer,
              username: newUsername,
            };
            registerPeerEvents(peerObj);
            peersRef.current.push(peerObj);
            setPeers([...peersRef.current]);
          }
          break;
        case "room_deleted":
          handleLeaveRoom();
          break;
      }
    };

    ws.current.onclose = () => {
      hasAuthedRef.current = false;
    };

    return () => ws.current?.close();
  }, [authToken]);

  useEffect(() => {
    if (!authToken) return;
    const fetchRooms = async () => {
      try {
        const response = await fetch(`${API_URL}/api/rooms`);
        if (response.ok) setRooms(await response.json());
      } catch (err) {}
    };
    fetchRooms();
    let interval;
    if (!selectedRoom) interval = setInterval(fetchRooms, 3000);
    return () => {
      if (interval) clearInterval(interval);
    };
  }, [authToken, selectedRoom]);

  const handleAuth = async (email, password, username, isLogin) => {
    const endpoint = isLogin ? "/api/auth/login" : "/api/auth/register";
    const body = isLogin ? { email, password } : { email, password, username };
    const response = await fetch(`${API_URL}${endpoint}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    const data = await response.json();
    if (data.token) {
      setAuthToken(data.token);
      setUser(data.user);
      sessionStorage.setItem("authToken", data.token);
      sessionStorage.setItem("user", JSON.stringify(data.user));
    } else throw new Error(data.error || "Authentication failed");
  };

  const handleLogout = () => {
    setAuthToken(null);
    setUser(null);
    setSelectedRoom(null);
    sessionStorage.removeItem("authToken");
    sessionStorage.removeItem("user");
  };

  const handleCreateRoom = async (e) => {
    e.preventDefault();
    if (!newRoomName.trim()) return;
    try {
      const response = await fetch(`${API_URL}/api/rooms`, {
        method: "POST",
        headers: { 
          "Content-Type": "application/json",
          "Authorization": `Bearer ${authToken}`
        },
        body: JSON.stringify({
          name: newRoomName,
          maxMembers: 20,
        }),
      });
      if (!response.ok) throw new Error('Failed to create room');
      const { roomId } = await response.json();
      setNewRoomName("");
      setShowCreateModal(false);
      handleJoinRoom(roomId);
    } catch (error) {
      console.error(error);
      // Optionally show error to user
    }
  };

  const handleJoinByCode = async (e) => {
    e.preventDefault();
    const code = joinCodeInput.trim().toUpperCase();

    if (!code) {
      setJoinCodeError("Enter an invite code");
      return;
    }

    try {
      const response = await fetch(`${API_URL}/api/rooms/join-by-code`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ code }),
      });

      const data = await response.json();
      if (!response.ok) {
        setJoinCodeError(data.error || "Invalid invite code");
        return;
      }

      setJoinCodeError("");
      setJoinCodeInput("");
      handleJoinRoom(data.roomId);
    } catch (error) {
      setJoinCodeError("Unable to join by code right now");
    }
  };

  const handleJoinRoom = (roomId) => {
    if (selectedRoom === roomId) return;
    setSelectedRoom(roomId);
    sessionStorage.setItem("selectedRoom", roomId);
    setIsRoomReady(false);
    setMessages([]);
    setRoomMembers([]);
    setInviteCopyFeedback("");
    setPomodoroState({ isRunning: false, timeLeft: 1500, isBreak: false });
    setFocusMode(false);

    sendJoinRoom(roomId);

    // Auto-enable camera and microphone when joining room
    ensureLocalStream(true).catch((err) => {
      console.warn("Could not auto-enable media:", err);
      // Continue without media if permissions are denied
    });
    initWebRTC();
  };

  const handleCopyInviteCode = async (code) => {
    if (!code) return;
    try {
      await navigator.clipboard.writeText(code);
      setInviteCopyFeedback("Copied");
      setTimeout(() => setInviteCopyFeedback(""), 1200);
    } catch (error) {
      setInviteCopyFeedback("Copy failed");
      setTimeout(() => setInviteCopyFeedback(""), 1200);
    }
  };

  const handleLeaveRoom = () => {
    setSelectedRoom(null);
    sessionStorage.removeItem("selectedRoom");
    setIsRoomReady(false);

    // Stop local media tracks to free camera
    if (localStream) {
      localStream.getTracks().forEach((track) => track.stop());
    }
    setLocalStream(null);

    // Stop local screen sharing if active
    if (localScreenStream) {
      localScreenStream.getTracks().forEach((track) => track.stop());
    }
    setLocalScreenStream(null);

    peersRef.current.forEach((p) => p.peer.destroy());
    setPeers([]);
    peersRef.current = [];

    ws.current?.close();
    window.location.reload();
  };

  const handleDeleteRoom = async () => {
    if (!selectedRoom) return;
    try {
      await fetch(`${API_URL}/api/rooms/${selectedRoom}`, {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ userId: user.id }),
      });
    } catch (err) {
      console.error("Failed to delete room:", err);
    }
  };

  const handleSendMessage = (e) => {
    e.preventDefault();
    if (!newMessage.trim() || focusMode || !isRoomReady) return;
    if (ws.current?.readyState === WebSocket.OPEN) {
      ws.current.send(
        JSON.stringify({ type: "chat_message", text: newMessage }),
      );
      setNewMessage("");
    }
  };

  const handlePomodoroStart = () => {
    if (!isRoomReady) return;
    const isBreak = customTimeInput === "5";
    const minutes = Number.parseInt(customTimeInput, 10);
    const duration = Number.isFinite(minutes)
      ? Math.max(1, minutes) * 60
      : 1500;
    if (ws.current?.readyState === WebSocket.OPEN) {
      ws.current.send(
        JSON.stringify({ type: "pomodoro_start", duration, isBreak }),
      );
    }
  };

  const handlePomodoroStop = () => {
    if (ws.current?.readyState === WebSocket.OPEN)
      ws.current.send(JSON.stringify({ type: "pomodoro_stop" }));
  };

  const handleToggleFocusMode = () => {
    if (ws.current?.readyState === WebSocket.OPEN)
      ws.current.send(JSON.stringify({ type: "toggle_focus_mode" }));
  };

  const formatTime = (seconds) => {
    const mins = Math.floor(seconds / 60);
    const secs = seconds % 60;
    return `${mins.toString().padStart(2, "0")}:${secs.toString().padStart(2, "0")}`;
  };

  const formatMessageTime = (timestamp) => {
    if (!timestamp) return "";
    return new Date(timestamp).toLocaleTimeString([], {
      hour: "2-digit",
      minute: "2-digit",
    });
  };

  const getSenderLabel = (msg) => {
    if (msg.userId && msg.userId === user?.id) return "You";
    if (msg.username && msg.username === user?.username) return "You";
    return msg.username || "Member";
  };

  const getInitials = (name) => {
    if (!name) return "?";
    return name.substring(0, 2).toUpperCase();
  };

  if (!authToken) {
    return <AuthPage onAuth={handleAuth} />;
  }

  if (!selectedRoom) {
    return (
      <div className="luxe-app">
        <header className="luxe-header">
          <div className="luxe-brand">Focus.</div>
          <div className="luxe-user-menu">
            <span className="luxe-welcome">Hello, {user?.username}</span>
            <button onClick={handleLogout} className="luxe-btn-logout">
              <LogOut size={16} /> Logout
            </button>
          </div>
        </header>
        <main className="luxe-main">
          <div className="luxe-main-top">
            <h1 className="luxe-title">Your Study Spaces</h1>
            <button
              className="luxe-btn-primary"
              onClick={() => setShowCreateModal(true)}
            >
              <Plus size={18} style={{ marginRight: "6px" }} /> New Space
            </button>
          </div>
          <div className="luxe-card join-code-card">
            <h3>Join With Invite Code</h3>
            <form className="join-code-form" onSubmit={handleJoinByCode}>
              <input
                type="text"
                placeholder="Enter code (e.g. A1B2C3)"
                value={joinCodeInput}
                onChange={(e) => {
                  setJoinCodeInput(e.target.value.toUpperCase());
                  if (joinCodeError) setJoinCodeError("");
                }}
                maxLength={6}
              />
              <button type="submit" className="luxe-btn-primary">
                Join
              </button>
            </form>
            {joinCodeError && (
              <p className="join-code-error">{joinCodeError}</p>
            )}
          </div>
          <div className="luxe-grid">
            {rooms.map((room) => (
              <div
                key={room.id}
                className="luxe-card space-card"
                onClick={() => handleJoinRoom(room.id)}
              >
                <div className="space-icon">{getInitials(room.name)}</div>
                <div className="space-info">
                  <h3>{room.name}</h3>
                  <p>
                    {room.members} / {room.maxMembers} students
                  </p>
                  <span className="space-code">Code: {room.inviteCode}</span>
                </div>
              </div>
            ))}
            {rooms.length === 0 && (
              <div className="luxe-empty">
                No active spaces found. Create one.
              </div>
            )}
          </div>
        </main>
        {showCreateModal && (
          <div className="luxe-modal-overlay">
            <div className="luxe-modal">
              <h2>Create a Space</h2>
              <form onSubmit={handleCreateRoom}>
                <div className="luxe-input-grp">
                  <label>Space Name</label>
                  <input
                    type="text"
                    value={newRoomName}
                    onChange={(e) => setNewRoomName(e.target.value)}
                    required
                    autoFocus
                  />
                </div>
                <div className="luxe-modal-actions">
                  <button
                    type="button"
                    className="luxe-btn-text cancel-btn"
                    onClick={() => setShowCreateModal(false)}
                  >
                    Cancel
                  </button>
                  <button type="submit" className="luxe-btn-primary">
                    Create
                  </button>
                </div>
              </form>
            </div>
          </div>
        )}
      </div>
    );
  }

  const activeRoomData = rooms.find((r) => r.id === selectedRoom) || {
    name: "Study Room",
  };

  return (
    <div className="luxe-app">
      <header className="luxe-header room-header">
        <button onClick={handleLeaveRoom} className="luxe-btn-text">
          <ChevronLeft size={20} /> Back
        </button>
        <h2 className="room-title">{activeRoomData.name}</h2>
        <div className="header-actions">
          <div className="invite-pill">
            <span>Code: {activeRoomData.inviteCode || "N/A"}</span>
            <button
              className="invite-copy-btn"
              onClick={() => handleCopyInviteCode(activeRoomData.inviteCode)}
            >
              <Copy size={14} />
            </button>
            {inviteCopyFeedback && (
              <span className="invite-copy-feedback">{inviteCopyFeedback}</span>
            )}
          </div>
          <button
            className={`screen-share-btn ${screenSharing ? "active" : ""}`}
            onClick={screenSharing ? stopScreenShare : startScreenShare}
            title={screenSharing ? "Stop Screen Share" : "Share Screen"}
          >
            <Monitor size={16} /> <span>{screenSharing ? "Stop Sharing" : "Share Screen"}</span>
          </button>
          {activeRoomData.createdBy === user.id && (
            <button
              className="luxe-btn-danger small"
              onClick={handleDeleteRoom}
              title="Delete Room"
            >
              <Trash2 size={16} /> <span>Delete Room</span>
            </button>
          )}
          <button
            className={`luxe-focus-btn ${focusMode ? "active" : ""}`}
            onClick={handleToggleFocusMode}
          >
            <Focus size={16} /> <span>Focus Mode</span>
          </button>
        </div>
      </header>

      <main className="luxe-study-layout">
        <div className="luxe-study-side">
          {/* New Video Area */}
          <div className="luxe-card video-card">
            <h3 className="card-lbl">Current Session</h3>
            <div className="video-grid">
              <div className="video-cell local-video">
                <video muted ref={userVideoRef} autoPlay playsInline />
                <span className="video-name">You ({user?.username})</span>
              </div>

              {peers.map((peerObj) => (
                <VideoElement
                  key={peerObj.peerID}
                  stream={peerObj.stream}
                  name={peerObj.username}
                />
              ))}
            </div>

            <div className="media-controls">
              <button
                type="button"
                className={`media-btn ${!micEnabled ? "danger" : ""}`}
                onClick={(e) => { e.preventDefault(); toggleMic(); }}
              >
                {micEnabled ? <Mic size={20} /> : <MicOff size={20} />}
              </button>
              <button
                type="button"
                className={`media-btn ${!cameraEnabled ? "danger" : ""}`}
                onClick={(e) => { e.preventDefault(); toggleCamera(); }}
              >
                {cameraEnabled ? (
                  <VideoIcon size={20} />
                ) : (
                  <VideoOff size={20} />
                )}
              </button>
              <button
                className="media-btn danger disconnect-btn"
                onClick={handleLeaveRoom}
                title="Leave Session"
              >
                <LogOut size={18} />
              </button>
            </div>
          </div>

          <div className="luxe-card timer-card">
            <h3 className="card-lbl">Timer</h3>
            <div
              className={`timer-huge ${pomodoroState.isRunning ? "running" : ""}`}
            >
              {formatTime(pomodoroState.timeLeft)}
            </div>
            <div className="timer-controls">
              {!pomodoroState.isRunning ? (
                <div className="timer-setup">
                  <div className="timer-presets">
                    <button
                      className={customTimeInput === "25" ? "active" : ""}
                      onClick={() => setCustomTimeInput("25")}
                    >
                      25m
                    </button>
                    <button
                      className={customTimeInput === "50" ? "active" : ""}
                      onClick={() => setCustomTimeInput("50")}
                    >
                      50m
                    </button>
                    <button
                      className={customTimeInput === "5" ? "active" : ""}
                      onClick={() => setCustomTimeInput("5")}
                    >
                      Break
                    </button>
                  </div>
                  <div className="custom-timer">
                    <input
                      type="number"
                      placeholder="Custom"
                      value={customTimeInput}
                      onChange={(e) => setCustomTimeInput(e.target.value)}
                      min="1"
                      max="120"
                    />
                    <span>minutes</span>
                  </div>
                  <button
                    className="luxe-btn-primary full start-timer-btn"
                    onClick={handlePomodoroStart}
                    disabled={!isRoomReady}
                  >
                    {isRoomReady ? "Start Timer" : "Joining Room..."}
                  </button>
                </div>
              ) : (
                <button
                  className="luxe-btn-danger"
                  onClick={handlePomodoroStop}
                >
                  Stop Timer
                </button>
              )}
            </div>
          </div>
        </div>

        <div className="luxe-study-main">
          <div className={`luxe-chat-container ${focusMode ? "focused" : ""}`}>
            {focusMode && (
              <div className="luxe-focus-overlay">
                <Focus size={32} />
                <h3>Focus mode is active</h3>
                <p>Chat is temporarily hidden.</p>
              </div>
            )}
            <div className="luxe-messages">
              {messages.map((msg, i) =>
                msg.isSystem ? (
                  <div key={i} className="luxe-sys-msg">
                    {msg.text}
                  </div>
                ) : (
                  <div
                    key={i}
                    className={`luxe-msg ${msg.username === user?.username ? "own" : ""}`}
                  >
                    {msg.username !== user?.username && (
                      <div className="msg-avatar">
                        {getInitials(msg.username)}
                      </div>
                    )}
                    <div className="msg-bubble-wrapper">
                      <span className="msg-author">
                        {getSenderLabel(msg)}
                        <span className="msg-time">
                          {formatMessageTime(msg.timestamp)}
                        </span>
                      </span>
                      <div className="msg-bubble">{msg.text}</div>
                    </div>
                  </div>
                ),
              )}
            </div>
            <form className="luxe-chat-input" onSubmit={handleSendMessage}>
              <input
                type="text"
                placeholder={
                  isRoomReady ? "Type a message..." : "Joining room..."
                }
                value={newMessage}
                onChange={(e) => setNewMessage(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    handleSendMessage(e);
                  }
                }}
                disabled={focusMode || !isRoomReady}
              />
              <button
                type="button"
                onClick={handleSendMessage}
                disabled={focusMode || !newMessage.trim() || !isRoomReady}
              >
                <Send size={18} />
              </button>
            </form>
          </div>
        </div>
      </main>

      {/* Draggable Screen Share Windows */}
      {localScreenStream && (
        <ScreenShareWindow
          stream={localScreenStream}
          name="You"
          isLocal={true}
          onStop={stopScreenShare}
        />
      )}
      {peers
        .filter((p) => p.screenStream)
        .map((p) => (
          <ScreenShareWindow
            key={`screen-${p.peerID}`}
            stream={p.screenStream}
            name={p.username}
            isLocal={false}
          />
        ))}
    </div>
  );
}

const ScreenShareWindow = ({ stream, name, isLocal, onStop }) => {
  const [position, setPosition] = useState({ x: 100, y: 100 });
  const [isDragging, setIsDragging] = useState(false);
  const [dragStart, setDragStart] = useState({ x: 0, y: 0 });
  const [isMinimized, setIsMinimized] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const videoRef = useRef();
  const windowRef = useRef();

  useEffect(() => {
    if (videoRef.current && stream) {
      videoRef.current.srcObject = stream;
    }
  }, [stream]);

  const handleMouseDown = (e) => {
    if (e.target.closest(".screen-share-header-btn")) return;
    
    setIsDragging(true);
    setDragStart({
      x: e.clientX - position.x,
      y: e.clientY - position.y,
    });
  };

  useEffect(() => {
    const handleMouseMove = (e) => {
      if (!isDragging) return;
      
      let newX = e.clientX - dragStart.x;
      let newY = e.clientY - dragStart.y;
      
      const headerHeight = 48;
      const minVisibleWidth = 80;
      const maxX = window.innerWidth - minVisibleWidth;
      const maxY = window.innerHeight - headerHeight;
      
      newX = Math.max(-150, Math.min(newX, maxX));
      newY = Math.max(0, Math.min(newY, maxY));
      
      setPosition({ x: newX, y: newY });
    };

    const handleMouseUp = () => {
      setIsDragging(false);
    };

    if (isDragging) {
      document.addEventListener("mousemove", handleMouseMove);
      document.addEventListener("mouseup", handleMouseUp);
    }

    return () => {
      document.removeEventListener("mousemove", handleMouseMove);
      document.removeEventListener("mouseup", handleMouseUp);
    };
  }, [isDragging, dragStart]);

  const toggleFullscreen = () => {
    setIsFullscreen(!isFullscreen);
    if (isMinimized) setIsMinimized(false);
  };

  const toggleMinimize = () => {
    setIsMinimized(!isMinimized);
    if (isFullscreen) setIsFullscreen(false);
  };

  const windowStyle = isFullscreen
    ? {
        position: "fixed",
        top: 0,
        left: 0,
        width: "100vw",
        height: "100vh",
        zIndex: 1000,
      }
    : {
        position: "fixed",
        left: `${position.x}px`,
        top: `${position.y}px`,
        width: isMinimized ? "280px" : "640px",
        height: isMinimized ? "auto" : "400px",
        zIndex: 900,
      };

  return (
    <div
      ref={windowRef}
      style={windowStyle}
      className={`screen-share-window ${isFullscreen ? "fullscreen" : ""} ${isMinimized ? "minimized" : ""}`}
    >
      <div
        className="screen-share-header"
        onMouseDown={isFullscreen ? null : handleMouseDown}
      >
        <span className="screen-share-title">
          {isLocal ? "Your Screen Share" : `${name}'s Screen`}
        </span>
        <div className="screen-share-controls">
          <button
            onClick={toggleMinimize}
            className="screen-share-header-btn"
            title={isMinimized ? "Maximize" : "Minimize"}
          >
            {isMinimized ? <ChevronUp size={16} /> : <ChevronDown size={16} />}
          </button>
          <button
            onClick={toggleFullscreen}
            className="screen-share-header-btn"
            title={isFullscreen ? "Exit Fullscreen" : "Fullscreen"}
          >
            {isFullscreen ? <Minimize2 size={16} /> : <Maximize2 size={16} />}
          </button>
          {isLocal && (
            <button
              onClick={onStop}
              className="screen-share-header-btn close-btn"
              title="Stop Sharing"
            >
              <X size={16} />
            </button>
          )}
        </div>
      </div>
      {!isMinimized && (
        <div className="screen-share-video-wrap">
          <video ref={videoRef} autoPlay playsInline />
        </div>
      )}
    </div>
  );
};

function AuthPage({ onAuth }) {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [username, setUsername] = useState("");
  const [isLogin, setIsLogin] = useState(true);
  const [error, setError] = useState("");

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError("");
    try {
      await onAuth(email, password, username, isLogin);
    } catch (err) {
      setError(err.message);
    }
  };

  return (
    <div className="luxe-auth-wrap">
      <div className="luxe-auth-card">
        <h2 className="auth-headline">Online Study Room (Virtual)</h2>
        <h1 className="auth-brand">Focus.</h1>
        <p className="auth-sub">
          {isLogin ? "Sign in to continue." : "Create a space for deep work."}
        </p>
        <form onSubmit={handleSubmit} className="auth-form">
          {!isLogin && (
            <div className="luxe-input">
              <input
                type="text"
                placeholder="Username"
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                required
              />
            </div>
          )}
          <div className="luxe-input">
            <input
              type="email"
              placeholder="Email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              required
            />
          </div>
          <div className="luxe-input">
            <input
              type="password"
              placeholder="Password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              required
            />
          </div>
          {error && <p className="luxe-err">{error}</p>}
          <button type="submit" className="luxe-btn-primary full">
            {isLogin ? "Sign In" : "Sign Up"}
          </button>
        </form>
        <button className="luxe-text-mode" onClick={() => setIsLogin(!isLogin)}>
          {isLogin ? "Create an account" : "Already have an account?"}
        </button>
      </div>
    </div>
  );
}

export default App;
