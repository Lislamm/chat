// =========================================================================
// SPATIAL CHAT - LÓGICA DE USUARIOS, SALA PÚBLICA EFÍMERA Y CHATS PRIVADOS
// =========================================================================

const STORAGE_USERS = "spatial_chat_users_v1";
const STORAGE_PRIVATE_MSGS = "spatial_chat_private_msgs_v1";
const STORAGE_ADDED_CONTACTS = "spatial_chat_added_contacts_v1";
const PUBLIC_ROOM_ID = "public_room";

// Canal en tiempo real entre pestañas activas del navegador
const syncChannel = new BroadcastChannel("spatial_chat_live_channel");

// Estado en memoria (La Sala Pública vive solo aquí y se borra al cerrar sesión)
let state = {
  currentUser: null,
  activeChatId: PUBLIC_ROOM_ID,
  publicMessages: [], // Efímero: no se guarda en localStorage
  selectedContactUsername: null,
  editMode: false,
  openMenuFor: null,
  mediaRecorder: null,
  audioChunks: [],
  isRecording: false
};

// Avatar SVG por defecto
function getDefaultAvatar(name = "U") {
  const letter = (name[0] || "U").toUpperCase();
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="100" height="100">
    <rect width="100" height="100" fill="#3b5260"/>
    <text x="50%" y="54%" dominant-baseline="middle" text-anchor="middle" fill="#ffffff" font-family="sans-serif" font-size="42" font-weight="bold">${letter}</text>
  </svg>`;
  return "data:image/svg+xml;utf8," + encodeURIComponent(svg);
}

const PUBLIC_ROOM_AVATAR =
  "data:image/svg+xml;utf8," +
  encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="100" height="100">
    <rect width="100" height="100" fill="#2c6e7f"/>
    <circle cx="50" cy="50" r="24" fill="none" stroke="#ffffff" stroke-width="5"/>
    <ellipse cx="50" cy="50" rx="11" ry="24" fill="none" stroke="#ffffff" stroke-width="4"/>
    <line x1="26" y1="50" x2="74" y2="50" stroke="#ffffff" stroke-width="4"/>
  </svg>`);

// Helpers de almacenamiento persistente (Usuarios y Chats Privados)
function getUsers() {
  return JSON.parse(localStorage.getItem(STORAGE_USERS) || "[]");
}

function saveUsers(users) {
  localStorage.setItem(STORAGE_USERS, JSON.stringify(users));
}

function getAddedContactsMap() {
  return JSON.parse(localStorage.getItem(STORAGE_ADDED_CONTACTS) || "{}");
}

function getUserAddedContacts(username) {
  const map = getAddedContactsMap();
  return map[username] || [];
}

function saveUserAddedContacts(username, list) {
  const map = getAddedContactsMap();
  map[username] = list;
  localStorage.setItem(STORAGE_ADDED_CONTACTS, JSON.stringify(map));
}

function getPrivateThreads() {
  return JSON.parse(localStorage.getItem(STORAGE_PRIVATE_MSGS) || "{}");
}

function savePrivateThreads(threads) {
  localStorage.setItem(STORAGE_PRIVATE_MSGS, JSON.stringify(threads));
}

function getThreadKey(userA, userB) {
  return [userA, userB].sort().join("__");
}

function formatTime(date = new Date()) {
  return date.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
}

// =========================================================================
// 1. AUTENTICACIÓN (REGISTRO E INICIO DE SESIÓN)
// =========================================================================
let authMode = "register"; // "register" | "login"

const tabRegister = document.getElementById("tab-register");
const tabLogin = document.getElementById("tab-login");
const groupDisplayname = document.getElementById("group-displayname");
const groupInterests = document.getElementById("group-interests");
const authSubtitle = document.getElementById("auth-subtitle");
const authSubmitBtn = document.getElementById("auth-submit-btn");
const authError = document.getElementById("auth-error");

tabRegister.addEventListener("click", () => {
  authMode = "register";
  tabRegister.classList.add("active");
  tabLogin.classList.remove("active");
  groupDisplayname.classList.remove("hidden");
  groupInterests.classList.remove("hidden");
  authSubtitle.textContent = "Crea tu cuenta para unirte a la sala";
  authSubmitBtn.textContent = "Crear cuenta y entrar";
  authError.classList.add("hidden");
});

tabLogin.addEventListener("click", () => {
  authMode = "login";
  tabLogin.classList.add("active");
  tabRegister.classList.remove("active");
  groupDisplayname.classList.add("hidden");
  groupInterests.classList.add("hidden");
  authSubtitle.textContent = "Ingresa con tu usuario y contraseña";
  authSubmitBtn.textContent = "Entrar al chat";
  authError.classList.add("hidden");
});

document.getElementById("auth-form").addEventListener("submit", (e) => {
  e.preventDefault();
  const username = document.getElementById("auth-username").value.trim().toLowerCase();
  const password = document.getElementById("auth-password").value.trim();
  const displayName = document.getElementById("auth-displayname").value.trim() || username;
  const interests = document.getElementById("auth-interests").value.trim() || "Sin especificar";

  const users = getUsers();

  if (authMode === "register") {
    if (users.some((u) => u.username === username)) {
      authError.textContent = "Ese nombre de usuario ya existe.";
      authError.classList.remove("hidden");
      return;
    }
    const newUser = {
      username,
      password,
      displayName,
      interests,
      avatar: getDefaultAvatar(displayName)
    };
    users.push(newUser);
    saveUsers(users);
    enterChatSession(newUser);
  } else {
    const found = users.find((u) => u.username === username && u.password === password);
    if (!found) {
      authError.textContent = "Usuario o contraseña incorrectos.";
      authError.classList.remove("hidden");
      return;
    }
    enterChatSession(found);
  }
});

function enterChatSession(user) {
  state.currentUser = user;
  state.activeChatId = PUBLIC_ROOM_ID;
  // Al iniciar sesión, la Sala Pública arranca limpia para este usuario activo
  state.publicMessages = [];
  state.editMode = false;
  state.openMenuFor = null;

  document.getElementById("auth-view").classList.add("hidden");
  document.getElementById("app-view").classList.remove("hidden");
  document.getElementById("auth-form").reset();
  authError.classList.add("hidden");

  updateProfileUI();
  switchNav("chats");
  openChat(PUBLIC_ROOM_ID);
}

// Cerrar sesión: borra historial de Sala Pública y regresa al inicio
document.getElementById("btn-logout").addEventListener("click", () => {
  state.currentUser = null;
  state.publicMessages = []; // Se elimina el historial de la sala pública
  state.activeChatId = PUBLIC_ROOM_ID;

  document.getElementById("app-view").classList.add("hidden");
  document.getElementById("auth-view").classList.remove("hidden");
});

// =========================================================================
// 2. NAVEGACIÓN ENTRE CHATS, CONTACTOS Y AJUSTES
// =========================================================================
document.querySelectorAll(".dock-item[data-nav]").forEach((btn) => {
  btn.addEventListener("click", () => switchNav(btn.dataset.nav));
});

function switchNav(section) {
  document.querySelectorAll(".dock-item[data-nav]").forEach((b) => {
    b.classList.toggle("active", b.dataset.nav === section);
  });

  document.getElementById("section-chats").classList.toggle("hidden", section !== "chats");
  document.getElementById("section-contacts").classList.toggle("hidden", section !== "contacts");
  document.getElementById("section-settings").classList.toggle("hidden", section !== "settings");

  if (section === "chats") renderChatList();
  if (section === "contacts") renderContactsList();
  if (section === "settings") loadSettingsForm();
}

// =========================================================================
// 3. LISTA DE CHATS (SALA PÚBLICA FIJA + CONTACTOS AGREGADOS)
// =========================================================================
document.getElementById("btn-toggle-edit").addEventListener("click", () => {
  state.editMode = !state.editMode;
  document.getElementById("btn-toggle-edit").textContent = state.editMode ? "Listo" : "Editar";
  renderChatList();
});

document.getElementById("search-chats").addEventListener("input", renderChatList);

function renderChatList() {
  if (!state.currentUser) return;
  const listEl = document.getElementById("chat-list");
  const query = document.getElementById("search-chats").value.toLowerCase();
  listEl.innerHTML = "";

  // 1. Primer contacto por defecto: SALA PÚBLICA (No se puede quitar)
  const lastPublic = state.publicMessages[state.publicMessages.length - 1];
  const publicPreview = lastPublic
    ? `${lastPublic.senderName}: ${lastPublic.type === "audio" ? "🎵 Audio" : lastPublic.text}`
    : "Toca para escribir o enviar audios en vivo";

  const publicRow = document.createElement("div");
  publicRow.className = `chat-row ${state.activeChatId === PUBLIC_ROOM_ID ? "active" : ""}`;
  publicRow.innerHTML = `
    <img src="${PUBLIC_ROOM_AVATAR}" alt="Sala pública" class="row-avatar" />
    <div class="row-info">
      <div class="row-top">
        <span class="row-name">Sala pública</span>
        <span class="row-time">${lastPublic ? lastPublic.time : "Fijado"}</span>
      </div>
      <div class="row-preview">${publicPreview}</div>
    </div>
    <span title="Fijado">📌</span>
  `;
  publicRow.addEventListener("click", () => openChat(PUBLIC_ROOM_ID));
  listEl.appendChild(publicRow);

  // 2. Contactos agregados por el usuario
  const addedUsernames = getUserAddedContacts(state.currentUser.username);
  const allUsers = getUsers();
  const threads = getPrivateThreads();

  const hintEl = document.getElementById("empty-chats-hint");
  hintEl.classList.toggle("hidden", addedUsernames.length > 0);

  addedUsernames.forEach((contactUsername) => {
    const contact = allUsers.find((u) => u.username === contactUsername);
    if (!contact) return;
    if (query && !contact.displayName.toLowerCase().includes(query)) return;

    const threadKey = getThreadKey(state.currentUser.username, contact.username);
    const msgs = threads[threadKey] || [];
    const lastMsg = msgs[msgs.length - 1];

    const row = document.createElement("div");
    row.className = `chat-row ${state.activeChatId === contact.username ? "active" : ""}`;
    row.innerHTML = `
      <img src="${contact.avatar}" alt="${contact.displayName}" class="row-avatar" />
      <div class="row-info">
        <div class="row-top">
          <span class="row-name">${contact.displayName}</span>
          <span class="row-time">${lastMsg ? lastMsg.time : ""}</span>
        </div>
        <div class="row-preview">${lastMsg ? lastMsg.text : "Toca para iniciar conversación"}</div>
      </div>
      <div class="row-actions">
        <button type="button" class="more-btn" title="Opciones">⋯</button>
      </div>
    `;

    // Clic principal en la fila -> abrir chat
    row.addEventListener("click", (e) => {
      if (e.target.closest(".more-btn") || e.target.closest(".context-menu")) return;
      openChat(contact.username);
    });

    // Botón de opciones ("Ver chat" / "Cerrar chat")
    const moreBtn = row.querySelector(".more-btn");
    moreBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      toggleContextMenu(row, contact.username);
    });

    if (state.editMode) {
      toggleContextMenu(row, contact.username, true);
    }

    listEl.appendChild(row);
  });
}

function toggleContextMenu(rowElement, contactUsername, forceOpen = false) {
  const existing = rowElement.querySelector(".context-menu");
  if (existing && !forceOpen) {
    existing.remove();
    return;
  }
  if (existing) return;

  const menu = document.createElement("div");
  menu.className = "context-menu";
  menu.innerHTML = `
    <button type="button" class="opt-view">Ver chat</button>
    <button type="button" class="opt-close danger">Cerrar chat</button>
  `;

  menu.querySelector(".opt-view").addEventListener("click", () => {
    menu.remove();
    openChat(contactUsername);
  });

  menu.querySelector(".opt-close").addEventListener("click", () => {
    const current = getUserAddedContacts(state.currentUser.username);
    const updated = current.filter((u) => u !== contactUsername);
    saveUserAddedContacts(state.currentUser.username, updated);
    if (state.activeChatId === contactUsername) {
      openChat(PUBLIC_ROOM_ID);
    }
    renderChatList();
  });

  rowElement.appendChild(menu);
}

// =========================================================================
// 4. CONTACTOS REGISTRADOS Y DETALLE DE PERFIL
// =========================================================================
document.getElementById("search-contacts").addEventListener("input", renderContactsList);
document.getElementById("close-profile-card").addEventListener("click", () => {
  document.getElementById("contact-profile-card").classList.add("hidden");
});

function renderContactsList() {
  const listEl = document.getElementById("contacts-list");
  const query = document.getElementById("search-contacts").value.toLowerCase();
  const users = getUsers().filter((u) => u.username !== state.currentUser.username);

  listEl.innerHTML = "";

  if (users.length === 0) {
    listEl.innerHTML = `<p class="hint-text">Aún no hay otros usuarios registrados. Abre otra pestaña y registra otro usuario para probar.</p>`;
    return;
  }

  users.forEach((user) => {
    if (query && !user.displayName.toLowerCase().includes(query) && !user.username.includes(query)) {
      return;
    }

    const row = document.createElement("div");
    row.className = "chat-row";
    row.innerHTML = `
      <img src="${user.avatar}" alt="${user.displayName}" class="row-avatar" />
      <div class="row-info">
        <div class="row-top">
          <span class="row-name">${user.displayName}</span>
          <span class="row-time">@${user.username}</span>
        </div>
        <div class="row-preview">Gustos: ${user.interests}</div>
      </div>
    `;
    row.addEventListener("click", () => showContactProfile(user));
    listEl.appendChild(row);
  });
}

function showContactProfile(user) {
  state.selectedContactUsername = user.username;
  document.getElementById("detail-avatar").src = user.avatar;
  document.getElementById("detail-name").textContent = user.displayName;
  document.getElementById("detail-username").textContent = `@${user.username}`;
  document.getElementById("detail-interests").textContent = user.interests;

  const added = getUserAddedContacts(state.currentUser.username);
  const btn = document.getElementById("btn-add-to-chat");
  if (added.includes(user.username)) {
    btn.textContent = "Abrir chat";
  } else {
    btn.textContent = "+ Agregar al chat";
  }

  document.getElementById("contact-profile-card").classList.remove("hidden");
}

document.getElementById("btn-add-to-chat").addEventListener("click", () => {
  if (!state.selectedContactUsername) return;
  const added = getUserAddedContacts(state.currentUser.username);

  if (!added.includes(state.selectedContactUsername)) {
    added.push(state.selectedContactUsername);
    saveUserAddedContacts(state.currentUser.username, added);
  }

  document.getElementById("contact-profile-card").classList.add("hidden");
  switchNav("chats");
  openChat(state.selectedContactUsername);
});

// =========================================================================
// 5. PERFIL Y AJUSTES (FOTO, NOMBRE Y GUSTOS)
// =========================================================================
function updateProfileUI() {
  if (!state.currentUser) return;
  document.getElementById("dock-user-avatar").src = state.currentUser.avatar;
}

function loadSettingsForm() {
  document.getElementById("settings-avatar-preview").src = state.currentUser.avatar;
  document.getElementById("settings-displayname").value = state.currentUser.displayName;
  document.getElementById("settings-interests").value = state.currentUser.interests;
  document.getElementById("settings-feedback").classList.add("hidden");
}

document.getElementById("avatar-file-input").addEventListener("change", (e) => {
  const file = e.target.files[0];
  if (!file) return;
  const reader = new FileReader();
  reader.onload = () => {
    document.getElementById("settings-avatar-preview").src = reader.result;
  };
  reader.readAsDataURL(file);
});

document.getElementById("btn-save-profile").addEventListener("click", () => {
  const newName = document.getElementById("settings-displayname").value.trim() || state.currentUser.username;
  const newInterests = document.getElementById("settings-interests").value.trim() || "Sin especificar";
  const newAvatar = document.getElementById("settings-avatar-preview").src;

  const users = getUsers();
  const idx = users.findIndex((u) => u.username === state.currentUser.username);
  if (idx !== -1) {
    users[idx].displayName = newName;
    users[idx].interests = newInterests;
    users[idx].avatar = newAvatar;
    saveUsers(users);
    state.currentUser = users[idx];
  }

  updateProfileUI();
  renderChatList();
  document.getElementById("settings-feedback").classList.remove("hidden");
});

// =========================================================================
// 6. CONVERSACIÓN ACTIVA, SALA PÚBLICA EN TIEMPO REAL Y AUDIOS
// =========================================================================
function openChat(chatId) {
  state.activeChatId = chatId;
  const isPublic = chatId === PUBLIC_ROOM_ID;

  // Mostrar/ocultar controles de audio solo en Sala Pública
  document.getElementById("btn-attach-audio").classList.toggle("hidden", !isPublic);
  document.getElementById("btn-record-audio").classList.toggle("hidden", !isPublic);

  if (isPublic) {
    document.getElementById("active-chat-avatar").src = PUBLIC_ROOM_AVATAR;
    document.getElementById("active-chat-title").textContent = "Sala pública";
    document.getElementById("active-chat-status").textContent = "En vivo • Todos los usuarios activos";
  } else {
    const contact = getUsers().find((u) => u.username === chatId);
    if (!contact) return;
    document.getElementById("active-chat-avatar").src = contact.avatar;
    document.getElementById("active-chat-title").textContent = contact.displayName;
    document.getElementById("active-chat-status").textContent = `Chat privado • @${contact.username}`;
  }

  renderChatList();
  renderMessages();
}

function renderMessages() {
  const container = document.getElementById("messages-list");
  container.innerHTML = "";

  let msgs = [];
  if (state.activeChatId === PUBLIC_ROOM_ID) {
    msgs = state.publicMessages;
  } else {
    const threads = getPrivateThreads();
    const key = getThreadKey(state.currentUser.username, state.activeChatId);
    msgs = threads[key] || [];
  }

  msgs.forEach((msg) => {
    const isOutgoing = msg.senderUsername === state.currentUser.username;
    const wrapper = document.createElement("div");
    wrapper.className = `msg-wrapper ${isOutgoing ? "outgoing" : "incoming"}`;

    const bodyHtml =
      msg.type === "audio"
        ? `<audio controls src="${msg.audioUrl}"></audio>`
        : `<div>${escapeHtml(msg.text)}</div>`;

    wrapper.innerHTML = `
      <img src="${msg.senderAvatar}" alt="${msg.senderName}" class="msg-avatar" />
      <div class="msg-content-col">
        <span class="msg-sender-name">${msg.senderName}</span>
        <div class="msg-bubble">${bodyHtml}</div>
        <span class="msg-time">${msg.time}</span>
      </div>
    `;
    container.appendChild(wrapper);
  });

  const scrollArea = document.getElementById("messages-container");
  scrollArea.scrollTop = scrollArea.scrollHeight;
}

function escapeHtml(text) {
  const div = document.createElement("div");
  div.textContent = text;
  return div.innerHTML;
}

// Enviar mensaje de texto
document.getElementById("btn-send-msg").addEventListener("click", sendTextMessage);
document.getElementById("message-input").addEventListener("keydown", (e) => {
  if (e.key === "Enter") sendTextMessage();
});

function sendTextMessage() {
  const input = document.getElementById("message-input");
  const text = input.value.trim();
  if (!text || !state.currentUser) return;

  const messageObj = {
    senderUsername: state.currentUser.username,
    senderName: state.currentUser.displayName,
    senderAvatar: state.currentUser.avatar,
    type: "text",
    text,
    time: formatTime()
  };

  if (state.activeChatId === PUBLIC_ROOM_ID) {
    state.publicMessages.push(messageObj);
    // Difundir en tiempo real a otros usuarios conectados en pestañas activas
    syncChannel.postMessage({ type: "PUBLIC_MSG", payload: messageObj });
  } else {
    const threads = getPrivateThreads();
    const key = getThreadKey(state.currentUser.username, state.activeChatId);
    if (!threads[key]) threads[key] = [];
    threads[key].push(messageObj);
    savePrivateThreads(threads);
    syncChannel.postMessage({
      type: "PRIVATE_MSG",
      to: state.activeChatId,
      from: state.currentUser.username
    });
  }

  input.value = "";
  renderMessages();
  renderChatList();
}

// Subir archivo de audio en Sala Pública
document.getElementById("audio-file-input").addEventListener("change", (e) => {
  const file = e.target.files[0];
  if (!file || state.activeChatId !== PUBLIC_ROOM_ID) return;

  const reader = new FileReader();
  reader.onload = () => {
    broadcastAudioMessage(reader.result);
  };
  reader.readAsDataURL(file);
  e.target.value = "";
});

// Grabar nota de voz con el micrófono en Sala Pública
document.getElementById("btn-record-audio").addEventListener("click", async () => {
  if (state.activeChatId !== PUBLIC_ROOM_ID) return;
  const btn = document.getElementById("btn-record-audio");

  if (!state.isRecording) {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      state.mediaRecorder = new MediaRecorder(stream);
      state.audioChunks = [];

      state.mediaRecorder.ondataavailable = (ev) => state.audioChunks.push(ev.data);
      state.mediaRecorder.onstop = () => {
        const blob = new Blob(state.audioChunks, { type: "audio/webm" });
        const reader = new FileReader();
        reader.onload = () => broadcastAudioMessage(reader.result);
        reader.readAsDataURL(blob);
        stream.getTracks().forEach((t) => t.stop());
      };

      state.mediaRecorder.start();
      state.isRecording = true;
      btn.classList.add("recording");
    } catch {
      alert("No se pudo acceder al micrófono. Verifica los permisos del navegador.");
    }
  } else {
    state.mediaRecorder.stop();
    state.isRecording = false;
    btn.classList.remove("recording");
  }
});

function broadcastAudioMessage(audioDataUrl) {
  const audioMsg = {
    senderUsername: state.currentUser.username,
    senderName: state.currentUser.displayName,
    senderAvatar: state.currentUser.avatar,
    type: "audio",
    audioUrl: audioDataUrl,
    time: formatTime()
  };
  state.publicMessages.push(audioMsg);
  syncChannel.postMessage({ type: "PUBLIC_MSG", payload: audioMsg });
  renderMessages();
  renderChatList();
}

// Escuchar mensajes en tiempo real desde otras pestañas activas
syncChannel.onmessage = (event) => {
  if (!state.currentUser) return; // Si no hay sesión activa, ignora la sala pública

  if (event.data.type === "PUBLIC_MSG") {
    state.publicMessages.push(event.data.payload);
    if (state.activeChatId === PUBLIC_ROOM_ID) renderMessages();
    renderChatList();
  }

  if (event.data.type === "PRIVATE_MSG" && event.data.to === state.currentUser.username) {
    if (state.activeChatId === event.data.from) renderMessages();
    renderChatList();
  }
};
