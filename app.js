/* ==========================================================================
   TASKIT APPLICATION CONTROLLER & STATE ENGINE (app.js)
   ========================================================================== */

// 1. Initial State & Data Persistence Layer with Firebase Syncing
class TaskState {
  constructor() {
    this.STORAGE_KEY = 'taskit_app_state';
    this.CONFIG_STORAGE_KEY = 'taskit_firebase_config';
    this.OFFLINE_MODE_KEY = 'taskit_stay_offline';
    
    // Seed default tasks matching the screenshot on first load
    this.defaultTasks = [
      {
        id: 'task-1',
        title: 'Complete project proposal',
        category: 'Work',
        dueDate: 'Today',
        completed: false,
        important: true,
        createdAt: 1770000000001
      },
      {
        id: 'task-2',
        title: 'Schedule team meeting',
        category: 'Work',
        dueDate: 'Tomorrow',
        completed: false,
        important: false,
        createdAt: 1770000000002
      },
      {
        id: 'task-3',
        title: 'Review pull requests',
        category: 'Work',
        dueDate: 'Today',
        completed: true,
        important: false,
        createdAt: 1770000000003
      },
      {
        id: 'task-4',
        title: 'Gym workout',
        category: 'Health',
        dueDate: 'Today',
        completed: false,
        important: true,
        createdAt: 1770000000004
      },
      {
        id: 'task-5',
        title: 'Buy groceries',
        category: 'Shopping',
        dueDate: 'Tomorrow',
        completed: false,
        important: true,
        createdAt: 1770000000005
      }
    ];

    // Core Properties
    this.tasks = [];
    this.currentFilter = 'all';
    this.currentCategory = 'All';
    this.searchQuery = '';
    
    // Firebase connection status
    this.firebaseApp = null;
    this.auth = null;
    this.db = null;
    this.currentUser = null;
    this.isFirebaseConnected = false;
    
    // Sync state
    this.unsubscribeFirestore = null;
    this.dbRef = null;

    // Local authentication fallback details (Session-bound)
    this.localUser = this.loadLocalUser();

    // Bootstrap Connection
    this.initFirebase();
  }

  // Central helper to notify the user on UI when database operations fail
  notifyError(actionMessage, error) {
    console.error(`${actionMessage}:`, error);
    if (window.Taskit && typeof window.Taskit.showToast === 'function') {
      let friendlyMsg = `${actionMessage}: ${error.message}`;
      const isPermissionDenied = error.code === 'permission-denied' || 
                                 error.code === 'PERMISSION_DENIED' || 
                                 error.message.includes('permission_denied') || 
                                 error.message.includes('Permission denied');
      if (isPermissionDenied) {
        friendlyMsg = "⚠️ Database Access Denied! Please configure your Realtime Database Rules in your Firebase Console (under Realtime Database > Rules) to allow authenticated reads/writes.";
      }
      window.Taskit.showToast(friendlyMsg, 'info');
    }
  }

  // Auto-detect and configure Firebase Connection safely
  initFirebase() {
    let config = null;

    // 1. Check if configured in firebase-config.js
    if (window.firebaseConfig && window.firebaseConfig.apiKey) {
      config = window.firebaseConfig;
      console.log("Firebase config detected from firebase-config.js");
    } 
    // 2. Check if configured in localStorage
    else {
      const savedConfig = localStorage.getItem(this.CONFIG_STORAGE_KEY);
      if (savedConfig) {
        try {
          config = JSON.parse(savedConfig);
          console.log("Firebase config loaded from local storage settings");
        } catch (e) {
          console.error("Failed to parse saved Firebase config from storage", e);
        }
      }
    }

    // Initialize safely using typeof check to prevent script ReferenceErrors if library is loading/missing!
    if (config && typeof firebase !== 'undefined') {
      try {
        this.firebaseApp = firebase.initializeApp(config);
        this.auth = firebase.auth();
        this.db = firebase.database();
        this.isFirebaseConnected = true;
        console.log("Firebase initialized successfully in compat mode.");
      } catch (error) {
        console.error("Firebase initialization failed:", error);
        this.isFirebaseConnected = false;
      }
    } else {
      console.log("Running in offline local mode (no Firebase config provided or Firebase SDK not loaded).");
      this.isFirebaseConnected = false;
      this.tasks = this.loadLocalStorageState();
    }
  }

  // Load local user from session details
  loadLocalUser() {
    const saved = sessionStorage.getItem('taskit_local_user');
    if (saved) {
      try {
        return JSON.parse(saved);
      } catch (e) {
        console.error("Failed to parse saved local user", e);
      }
    }
    return null;
  }

  // Save local user session details
  saveLocalUser(user) {
    if (user) {
      sessionStorage.setItem('taskit_local_user', JSON.stringify(user));
    } else {
      sessionStorage.removeItem('taskit_local_user');
    }
    this.localUser = user;
  }

  // Load from offline localStorage
  loadLocalStorageState() {
    const saved = localStorage.getItem(this.STORAGE_KEY);
    if (saved) {
      try {
        return JSON.parse(saved);
      } catch (e) {
        console.error("Failed to parse local task state, using defaults.", e);
      }
    }
    this.saveLocalStorageState(this.defaultTasks);
    return [...this.defaultTasks];
  }

  // Save to offline localStorage
  saveLocalStorageState(tasksToSave = this.tasks) {
    localStorage.setItem(this.STORAGE_KEY, JSON.stringify(tasksToSave));
  }

  // Get stay-offline status (session bound to prompt again when clicking links in new tabs!)
  getStayOffline() {
    return sessionStorage.getItem(this.OFFLINE_MODE_KEY) === 'true';
  }

  // Set stay-offline status
  setStayOffline(value) {
    sessionStorage.setItem(this.OFFLINE_MODE_KEY, String(value));
  }

  // Triggered when Firebase Auth state changes
  bindAuthChange(onUserChanged) {
    if (!this.isFirebaseConnected) {
      // Trigger callback with mock local user (if logged in) or null to ask for login!
      setTimeout(() => {
        onUserChanged(this.localUser);
      }, 50);
      return;
    }

    this.auth.onAuthStateChanged((user) => {
      this.currentUser = user;
      
      if (user) {
        // Stop offline mode once logged in successfully
        this.setStayOffline(false);
        // Start database listener
        this.startFirestoreListener(user.uid, onUserChanged);
      } else {
        // Disconnect database listener if logging out
        if (this.dbRef) {
          this.dbRef.off();
          this.dbRef = null;
        }
        this.tasks = [];
        onUserChanged(null);
      }
    });
  }

  // Real-time Database sync (keeps the same method name to avoid modifying other event bindings)
  startFirestoreListener(uid, onUpdateCallback) {
    if (this.dbRef) {
      this.dbRef.off();
    }

    this.dbRef = this.db.ref('users/' + uid + '/tasks');

    // Attach dynamic listener (starts with 0 tasks unless the user added some)
    this.dbRef.on('value', (snapshot) => {
      const syncedTasks = [];
      snapshot.forEach((childSnapshot) => {
        syncedTasks.push(childSnapshot.val());
      });
      // Sort descending by createdAt
      syncedTasks.sort((a, b) => b.createdAt - a.createdAt);
      this.tasks = syncedTasks;
      onUpdateCallback(this.currentUser);
    }, (error) => {
      this.notifyError("Database synchronizer failed", error);
    });
  }

  // Add Task
  addTask(title, category, dueDate, important) {
    const newTask = {
      id: 'task-' + Date.now(),
      title: title.trim(),
      category: category || 'Work',
      dueDate: dueDate || 'Today',
      completed: false,
      important: important || false,
      createdAt: Date.now()
    };

    if (this.isFirebaseConnected && this.currentUser) {
      this.db.ref('users/' + this.currentUser.uid + '/tasks/' + newTask.id).set(newTask)
        .catch(err => this.notifyError("Failed to create task in cloud", err));
    } else {
      this.tasks.unshift(newTask);
      this.saveLocalStorageState();
    }
    return newTask;
  }

  // Delete Task
  deleteTask(id) {
    const deletedTask = this.tasks.find(t => t.id === id);
    if (!deletedTask) return null;

    if (this.isFirebaseConnected && this.currentUser) {
      this.db.ref('users/' + this.currentUser.uid + '/tasks/' + id).remove()
        .catch(err => this.notifyError("Failed to delete task from cloud", err));
    } else {
      this.tasks = this.tasks.filter(t => t.id !== id);
      this.saveLocalStorageState();
    }
    return deletedTask;
  }

  // Toggle Completion State
  toggleComplete(id) {
    const task = this.tasks.find(t => t.id === id);
    if (!task) return null;

    const newCompletedVal = !task.completed;

    if (this.isFirebaseConnected && this.currentUser) {
      this.db.ref('users/' + this.currentUser.uid + '/tasks/' + id).update({ completed: newCompletedVal })
        .catch(err => this.notifyError("Failed to toggle complete status in cloud", err));
      
      // Speculatively toggle inside local memory for instant UI response before sync rounds back
      task.completed = newCompletedVal;
    } else {
      task.completed = newCompletedVal;
      this.saveLocalStorageState();
    }
    return task;
  }

  // Toggle Importance State
  toggleImportant(id) {
    const task = this.tasks.find(t => t.id === id);
    if (!task) return null;

    const newImportantVal = !task.important;

    if (this.isFirebaseConnected && this.currentUser) {
      this.db.ref('users/' + this.currentUser.uid + '/tasks/' + id).update({ important: newImportantVal })
        .catch(err => this.notifyError("Failed to toggle priority status in cloud", err));
      
      task.important = newImportantVal;
    } else {
      task.important = newImportantVal;
      this.saveLocalStorageState();
    }
    return task;
  }

  // Edit Task Title
  editTaskTitle(id, newTitle) {
    const task = this.tasks.find(t => t.id === id);
    if (!task || !newTitle.trim()) return null;

    const cleanedTitle = newTitle.trim();

    if (this.isFirebaseConnected && this.currentUser) {
      this.db.ref('users/' + this.currentUser.uid + '/tasks/' + id).update({ title: cleanedTitle })
        .catch(err => this.notifyError("Failed to update task title in cloud", err));
      
      task.title = cleanedTitle;
    } else {
      task.title = cleanedTitle;
      this.saveLocalStorageState();
    }
    return task;
  }

  // Retrieve Filtered Task Array
  getFilteredTasks() {
    return this.tasks.filter(task => {
      // 1. Metric filter (dashboard cards)
      if (this.currentFilter === 'pending' && task.completed) return false;
      if (this.currentFilter === 'completed' && !task.completed) return false;
      if (this.currentFilter === 'important' && !task.important) return false;

      // 2. Sidebar category folder filter
      if (this.currentCategory !== 'All' && task.category !== this.currentCategory) return false;

      // 3. Live search text filtering
      if (this.searchQuery) {
        const query = this.searchQuery.toLowerCase();
        const matchesTitle = task.title.toLowerCase().includes(query);
        const matchesCategory = task.category.toLowerCase().includes(query);
        return matchesTitle || matchesCategory;
      }

      return true;
    });
  }

  // Calculate Metrics counts
  getMetrics() {
    return {
      total: this.tasks.length,
      pending: this.tasks.filter(t => !t.completed).length,
      important: this.tasks.filter(t => t.important).length,
      completed: this.tasks.filter(t => t.completed).length
    };
  }
}

// 2. Dynamic UI Controller View Layer
class TaskitUI {
  constructor(stateEngine) {
    this.state = stateEngine;
    this.authMode = 'login'; // 'login' or 'register'
    this.hasShownLoginToast = false;
    
    this.cacheDOM();
    this.initTheme();
    this.bindEvents();
    
    // Bind Auth Lifecycle Change
    this.state.bindAuthChange((user) => this.handleAuthStateChanged(user));
    
    this.render();
  }

  // Cache DOM nodes safely
  cacheDOM() {
    // Top Nav bar items
    this.searchInput = document.getElementById('search-input');
    this.notificationBtn = document.getElementById('notification-trigger');
    this.themeToggle = document.getElementById('theme-toggle');
    this.configBtn = document.getElementById('config-trigger');
    this.profileAvatar = document.getElementById('profile-trigger');
    this.menuTrigger = document.getElementById('menu-trigger');
    
    // Hero details
    this.mainTitle = document.getElementById('main-title');
    this.mainSubtitle = document.getElementById('main-subtitle');
    
    // Dashboard Counters
    this.countTotal = document.getElementById('count-total');
    this.countPending = document.getElementById('count-pending');
    this.countImportant = document.getElementById('count-important');
    this.countCompleted = document.getElementById('count-completed');
    this.metricCards = document.querySelectorAll('.metric-card');
    
    // Task Form Creator elements
    this.taskForm = document.getElementById('task-form');
    this.taskTitleInput = document.getElementById('task-title-input');
    this.categorySelect = document.getElementById('category-select');
    this.dateSelect = document.getElementById('date-select');
    this.priorityBtn = document.getElementById('priority-toggle-btn');
    this.formDrawer = document.getElementById('creator-drawer');
    
    // Filter Badge Bar
    this.filterBadge = document.getElementById('active-filter-badge');
    this.filterTypeName = document.getElementById('filter-type-name');
    this.clearFilterBtn = document.getElementById('clear-filter-btn');
    
    // List container & empty state
    this.taskListContainer = document.getElementById('task-list-container');
    this.emptyState = document.getElementById('empty-state-view');
    
    // Sidebar drawer elements
    this.sidebarOverlay = document.getElementById('sidebar-overlay');
    this.closeSidebarBtn = document.getElementById('close-sidebar-btn');
    this.sidebarCategories = document.getElementById('sidebar-categories');
    
    // Toast Container
    this.toastWrapper = document.getElementById('toast-wrapper');
    
    // Unified Auth screen elements matching screenshot
    this.authScreen = document.getElementById('auth-screen');
    this.authBrandTitle = document.getElementById('auth-brand-title');
    this.authFormElement = document.getElementById('auth-form-element');
    this.authEmailInput = document.getElementById('auth-email');
    this.authPasswordInput = document.getElementById('auth-password');
    this.authSubmitBtn = document.getElementById('auth-submit-btn');
    this.authFooterText = document.getElementById('auth-footer-text');
    this.authToggleModeBtn = document.getElementById('auth-toggle-mode-btn');
    this.googleAuthBtn = document.getElementById('google-auth-btn');
    this.googleAuthBtnText = document.getElementById('google-auth-btn-text');
    this.authOfflineBtn = document.getElementById('auth-offline-btn');
    
    // Password visibility eye toggle elements safely (defensive null checks!)
    this.togglePasswordBtn = document.getElementById('toggle-password-visibility');
    this.eyeIcon = this.togglePasswordBtn ? this.togglePasswordBtn.querySelector('.eye-icon') : null;
    this.eyeOffIcon = this.togglePasswordBtn ? this.togglePasswordBtn.querySelector('.eye-off-icon') : null;
    
    // Expandable Settings Modal
    this.configModal = document.getElementById('config-modal');
    this.closeConfigModalBtn = document.getElementById('close-config-modal-btn');
    this.configPasteArea = document.getElementById('config-paste-area');
    this.saveConfigBtn = document.getElementById('save-config-btn');
    this.clearConfigBtn = document.getElementById('clear-config-btn');
    this.configStatusLabel = document.getElementById('config-status-label');
    
    // Profile Popover Details Dropdown
    this.profilePopover = document.getElementById('profile-popover');
    this.popoverAvatarDisplay = document.getElementById('popover-avatar-display');
    this.popoverUsername = document.getElementById('popover-username');
    this.popoverEmail = document.getElementById('popover-email');
    this.popoverConfigBtn = document.getElementById('popover-config-btn');
    this.popoverLogoutBtn = document.getElementById('popover-logout-btn');

    // Drawer priority trigger flag
    this.drawerPriorityActive = false;
  }

  initTheme() {
    const savedTheme = localStorage.getItem('taskit_theme') || 'light';
    if (savedTheme === 'dark') {
      document.body.classList.add('dark-theme');
    } else {
      document.body.classList.remove('dark-theme');
    }
  }

  // Bind Events defensively to prevent null reference script halts
  bindEvents() {
    // 1. Task Creation Events
    if (this.taskForm) {
      this.taskForm.addEventListener('submit', (e) => this.handleTaskSubmit(e));
    }
    
    if (this.taskTitleInput && this.formDrawer) {
      this.taskTitleInput.addEventListener('focus', () => {
        this.formDrawer.classList.add('expanded');
      });
    }
    
    if (this.priorityBtn) {
      this.priorityBtn.addEventListener('click', () => {
        this.drawerPriorityActive = !this.drawerPriorityActive;
        this.priorityBtn.classList.toggle('active', this.drawerPriorityActive);
        this.priorityBtn.setAttribute('aria-pressed', this.drawerPriorityActive);
      });
    }

    document.addEventListener('click', (e) => {
      if (this.taskForm && this.formDrawer && !this.taskForm.contains(e.target) && !this.formDrawer.contains(e.target)) {
        this.formDrawer.classList.remove('expanded');
      }
    });

    // 2. Dashboard cards filtering trigger
    if (this.metricCards) {
      this.metricCards.forEach(card => {
        card.addEventListener('click', () => {
          const filterVal = card.dataset.filter;
          this.setMetricFilter(filterVal);
        });
        
        // Accessibility trigger
        card.addEventListener('keydown', (e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            card.click();
          }
        });
      });
    }

    // 3. Clear Filters
    if (this.clearFilterBtn) {
      this.clearFilterBtn.addEventListener('click', () => {
        this.resetAllFilters();
      });
    }

    // 4. Live Search filtering trigger
    if (this.searchInput) {
      this.searchInput.addEventListener('input', () => {
        this.state.searchQuery = this.searchInput.value;
        this.renderTaskList();
      });
    }

    // 5. Sidebar folder navigation
    if (this.menuTrigger) {
      this.menuTrigger.addEventListener('click', () => this.toggleSidebar(true));
    }
    if (this.closeSidebarBtn) {
      this.closeSidebarBtn.addEventListener('click', () => this.toggleSidebar(false));
    }
    if (this.sidebarOverlay) {
      this.sidebarOverlay.addEventListener('click', (e) => {
        if (e.target === this.sidebarOverlay) this.toggleSidebar(false);
      });
    }

    if (this.sidebarCategories) {
      this.sidebarCategories.querySelectorAll('li').forEach(item => {
        item.addEventListener('click', () => {
          this.sidebarCategories.querySelectorAll('li').forEach(l => l.classList.remove('active'));
          item.classList.add('active');
          
          const cat = item.dataset.cat;
          this.state.currentCategory = cat;
          
          this.updateHeroTitle();
          this.renderTaskList();
          this.toggleSidebar(false);
          this.showToast(`Switched folder category to: ${cat}`, 'info');
        });
      });
    }

    // 6. Extras (Notification bell toggle highlight)
    if (this.notificationBtn) {
      this.notificationBtn.addEventListener('click', () => {
        this.notificationBtn.classList.toggle('active');
        const isActive = this.notificationBtn.classList.contains('active');
        this.showToast(isActive ? 'Notifications enabled.' : 'Notifications muted.', 'info');
      });
    }

    if (this.themeToggle) {
      this.themeToggle.addEventListener('click', () => this.toggleTheme());
    }

    // 8. Rebranded Auth Form Event triggers matching screenshot card
    if (this.authFormElement) {
      this.authFormElement.addEventListener('submit', (e) => this.handleAuthSubmit(e));
    }
    if (this.authToggleModeBtn) {
      this.authToggleModeBtn.addEventListener('click', () => this.toggleAuthMode());
    }
    if (this.googleAuthBtn) {
      this.googleAuthBtn.addEventListener('click', () => this.handleGoogleAuth());
    }
    if (this.togglePasswordBtn) {
      this.togglePasswordBtn.addEventListener('click', () => this.togglePasswordVisibility());
    }
    
    // Fallback to offline triggers
    if (this.authOfflineBtn) {
      this.authOfflineBtn.addEventListener('click', () => {
        this.state.setStayOffline(true);
        this.state.tasks = this.state.loadLocalStorageState();
        this.showToast('Switched to Offline Mode', 'info');
        if (this.authScreen) this.authScreen.style.display = 'none';
        this.render();
      });
    }

    // 9. Profile Avatar Popover hooks
    if (this.profileAvatar) {
      this.profileAvatar.addEventListener('click', (e) => {
        e.stopPropagation();
        if (this.profilePopover) {
          const isOpen = this.profilePopover.style.display === 'flex';
          this.profilePopover.style.display = isOpen ? 'none' : 'flex';
        }
      });
    }

    document.addEventListener('click', (e) => {
      if (this.profileAvatar && this.profilePopover && !this.profileAvatar.contains(e.target) && !this.profilePopover.contains(e.target)) {
        this.profilePopover.style.display = 'none';
      }
    });

    if (this.popoverLogoutBtn) {
      this.popoverLogoutBtn.addEventListener('click', () => this.handleLogout());
    }
    if (this.popoverConfigBtn) {
      this.popoverConfigBtn.addEventListener('click', () => {
        if (this.profilePopover) this.profilePopover.style.display = 'none';
        this.toggleConfigModal(true);
      });
    }

    // 10. Sync Configuration Modal events
    if (this.configBtn) {
      this.configBtn.addEventListener('click', () => this.toggleConfigModal(true));
    }
    if (this.closeConfigModalBtn) {
      this.closeConfigModalBtn.addEventListener('click', () => this.toggleConfigModal(false));
    }
    if (this.configModal) {
      this.configModal.addEventListener('click', (e) => {
        if (e.target === this.configModal) this.toggleConfigModal(false);
      });
    }
    if (this.saveConfigBtn) {
      this.saveConfigBtn.addEventListener('click', () => this.handleSaveFirebaseConfig());
    }
    if (this.clearConfigBtn) {
      this.clearConfigBtn.addEventListener('click', () => this.handleClearFirebaseConfig());
    }
  }

  // Handle Firebase Auth state changes
  handleAuthStateChanged(user) {
    if (user) {
      console.log("User logged in successfully:", user.email);
      
      // Close login overlay screen
      if (this.authScreen) this.authScreen.style.display = 'none';
      
      // Update popover metadata details
      const usernameStr = user.displayName || user.email.split('@')[0];
      const initials = usernameStr.substring(0, 2).toUpperCase();
      
      if (this.profileAvatar) this.profileAvatar.textContent = initials;
      if (this.popoverAvatarDisplay) this.popoverAvatarDisplay.textContent = initials;
      if (this.popoverUsername) this.popoverUsername.textContent = usernameStr;
      if (this.popoverEmail) this.popoverEmail.textContent = user.email;
      
      if (this.popoverLogoutBtn) this.popoverLogoutBtn.style.display = 'flex';
      
      // Only show the welcome login toast once per session!
      if (!this.hasShownLoginToast) {
        this.showToast(`Logged in as: ${usernameStr}`, 'success');
        this.hasShownLoginToast = true;
      }
    } else {
      // Offline fallback check
      if (this.profileAvatar) this.profileAvatar.textContent = 'JD';
      if (this.popoverAvatarDisplay) this.popoverAvatarDisplay.textContent = 'JD';
      if (this.popoverUsername) this.popoverUsername.textContent = 'Guest User';
      if (this.popoverEmail) this.popoverEmail.textContent = 'Offline Mode';
      if (this.popoverLogoutBtn) this.popoverLogoutBtn.style.display = 'none';
      
      // Reset toast flag so it can show again on the next login
      this.hasShownLoginToast = false;

      const stayOffline = this.state.getStayOffline();

      // Show login screens always on new sessions/links unless stayOffline clicked in this session!
      if (!stayOffline) {
        if (this.authScreen) this.authScreen.style.display = 'flex';
      } else {
        if (this.authScreen) this.authScreen.style.display = 'none';
      }
    }
    this.render();
  }

  // Toggle Auth Mode
  toggleAuthMode() {
    this.authMode = this.authMode === 'login' ? 'register' : 'login';
    
    if (this.authMode === 'login') {
      if (this.googleAuthBtnText) this.googleAuthBtnText.textContent = 'Sign in with Google';
      if (this.authSubmitBtn) this.authSubmitBtn.textContent = 'Sign In';
      if (this.authFooterText) this.authFooterText.textContent = "Don't have an account?";
      if (this.authToggleModeBtn) this.authToggleModeBtn.textContent = 'Sign up';
    } else {
      if (this.googleAuthBtnText) this.googleAuthBtnText.textContent = 'Sign up with Google';
      if (this.authSubmitBtn) this.authSubmitBtn.textContent = 'Sign Up';
      if (this.authFooterText) this.authFooterText.textContent = 'Already have an account?';
      if (this.authToggleModeBtn) this.authToggleModeBtn.textContent = 'Sign in';
    }
  }

  // Toggle Password Text/Password type visibility
  togglePasswordVisibility() {
    if (!this.authPasswordInput || !this.eyeIcon || !this.eyeOffIcon) return;
    
    const isPassword = this.authPasswordInput.type === 'password';
    this.authPasswordInput.type = isPassword ? 'text' : 'password';
    
    if (isPassword) {
      this.eyeIcon.style.display = 'none';
      this.eyeOffIcon.style.display = 'block';
    } else {
      this.eyeIcon.style.display = 'block';
      this.eyeOffIcon.style.display = 'none';
    }
  }

  // Handle Form Authentication Submit
  handleAuthSubmit(e) {
    e.preventDefault();
    const email = this.authEmailInput ? this.authEmailInput.value.trim() : '';
    const pass = this.authPasswordInput ? this.authPasswordInput.value : '';

    // Detailed User-Friendly Validation Feedback
    if (!email) {
      this.showToast('Please enter your email address.', 'info');
      return;
    }
    if (!email.includes('@')) {
      this.showToast('Please enter a valid email address.', 'info');
      return;
    }
    if (!pass) {
      this.showToast('Please enter your password.', 'info');
      return;
    }
    if (pass.length < 6) {
      this.showToast('Password must be at least 6 characters.', 'info');
      return;
    }

    if (!this.state.isFirebaseConnected) {
      // Alert and open configuration settings modal!
      this.showToast('Please connect your Firebase project inside Settings to authenticate!', 'info');
      this.toggleConfigModal(true);
      return;
    }

    const translateError = (error, actionType) => {
      console.error(`${actionType} failed:`, error);
      let friendlyMsg = error.message;

      switch(error.code) {
        case 'auth/operation-not-allowed':
          friendlyMsg = "⚠️ Sign-in method is DISABLED in your Firebase Console! You must go to Firebase Console > Authentication > Sign-in method, and ENABLE 'Email/Password'.";
          break;
        case 'auth/user-not-found':
          friendlyMsg = "🔍 No account found with this email. Please click 'Sign up' below to register first!";
          break;
        case 'auth/wrong-password':
          friendlyMsg = "🔑 Incorrect password. Please try again.";
          break;
        case 'auth/email-already-in-use':
          friendlyMsg = "✉️ This email is already registered. Please click 'Sign in' below to login.";
          break;
        case 'auth/weak-password':
          friendlyMsg = "🔒 Password is too weak. Please use a stronger password (min 6 characters).";
          break;
        case 'auth/invalid-email':
          friendlyMsg = "📧 Invalid email address format. Please check your typing.";
          break;
      }
      this.showToast(friendlyMsg, 'info');
    };

    if (this.authMode === 'login') {
      this.state.auth.signInWithEmailAndPassword(email, pass)
        .catch(error => translateError(error, 'Login'));
    } else {
      this.state.auth.createUserWithEmailAndPassword(email, pass)
        .catch(error => translateError(error, 'Signup'));
    }
  }

  // Google Popup Login flow
  handleGoogleAuth() {
    if (!this.state.isFirebaseConnected) {
      this.showToast('Please connect your Firebase project inside Settings to use Google Sign-In!', 'info');
      this.toggleConfigModal(true);
      return;
    }

    const provider = new firebase.auth.GoogleAuthProvider();
    // Enforce Google account selection popup (select_account prompt parameter)
    provider.setCustomParameters({
      prompt: 'select_account'
    });

    const translateGoogleError = (error) => {
      console.error("Google authentication failed:", error);
      let friendlyMsg = error.message;

      switch(error.code) {
        case 'auth/operation-not-allowed':
          friendlyMsg = "⚠️ Google Sign-In is DISABLED in your Firebase Console! You must go to Firebase Console > Authentication > Sign-in method, click 'Add new provider', and ENABLE 'Google' (make sure to set your support email!).";
          break;
        case 'auth/popup-closed-by-user':
          friendlyMsg = "Popup closed before sign-in completed. Please click Google Sign-In and try again.";
          break;
        case 'auth/popup-blocked':
          friendlyMsg = "🚫 Google popup was blocked by your browser! Please enable popups for this page and try again.";
          break;
      }
      this.showToast(friendlyMsg, 'info');
    };

    this.state.auth.signInWithPopup(provider)
      .catch(error => translateGoogleError(error));
  }

  // Sign out
  handleLogout() {
    if (this.state.isFirebaseConnected) {
      this.state.auth.signOut().then(() => {
        if (this.profilePopover) this.profilePopover.style.display = 'none';
        this.showToast('Logged out successfully', 'success');
        this.state.setStayOffline(false);
      }).catch(err => {
        console.error("Logout failed:", err);
      });
    } else {
      this.state.saveLocalUser(null);
      if (this.profilePopover) this.profilePopover.style.display = 'none';
      this.showToast('Logged out successfully', 'success');
      this.state.setStayOffline(false);
      this.handleAuthStateChanged(null);
    }
  }

  // Open/Close Sync Config modal
  toggleConfigModal(isOpen) {
    if (!this.configModal) return;
    this.configModal.style.display = isOpen ? 'flex' : 'none';
    if (isOpen) {
      // Fill current stored configuration if exists
      const savedConfig = localStorage.getItem(this.state.CONFIG_STORAGE_KEY);
      if (this.configPasteArea) {
        this.configPasteArea.value = savedConfig ? JSON.stringify(JSON.parse(savedConfig), null, 2) : '';
      }
      
      // Setup status tag details
      if (this.configStatusLabel) {
        if (this.state.isFirebaseConnected) {
          this.configStatusLabel.innerHTML = `Status: <span class="status-online">Connected (Cloud Syncing)</span>`;
        } else {
          this.configStatusLabel.innerHTML = `Status: <span class="status-offline">Offline Mode (LocalStorage)</span>`;
        }
      }
    }
  }

  // Save new pasted config details in local settings modal
  handleSaveFirebaseConfig() {
    if (!this.configPasteArea) return;
    const rawValue = this.configPasteArea.value.trim();
    if (!rawValue) return;

    let parsedConfig = null;
    try {
      // Allow pasting either raw JSON or a javascript object declaration block
      if (rawValue.includes('apiKey')) {
        // Strip variables if pasted copy block
        const cleaned = rawValue.replace(/const\s+\w+\s*=|let\s+\w+\s*=|var\s+\w+\s*=|firebaseConfig\s*=/g, '').replace(/;/g, '').trim();
        // Safe evaluation of JS object notation
        parsedConfig = new Function(`return ${cleaned}`)();
      } else {
        parsedConfig = JSON.parse(rawValue);
      }
    } catch (e) {
      console.error(e);
      alert("Invalid format! Please paste a valid JSON object including keys like apiKey, authDomain, projectId etc.");
      return;
    }

    if (parsedConfig && parsedConfig.apiKey && parsedConfig.projectId) {
      localStorage.setItem(this.state.CONFIG_STORAGE_KEY, JSON.stringify(parsedConfig));
      localStorage.removeItem(this.state.OFFLINE_MODE_KEY); // Reset offline fallback
      
      this.showToast('Config saved! Connecting...', 'success');
      this.toggleConfigModal(false);
      
      // Force page reboot to bind with the newly configured Firebase bridge!
      setTimeout(() => location.reload(), 1000);
    } else {
      alert("Config details incomplete! Missing required keys: apiKey and projectId.");
    }
  }

  // Delete saved configs
  handleClearFirebaseConfig() {
    if (confirm("Are you sure you want to disconnect from Firebase cloud sync? Your local offline tasks will remain safe.")) {
      localStorage.removeItem(this.state.CONFIG_STORAGE_KEY);
      localStorage.removeItem(this.state.OFFLINE_MODE_KEY);
      this.showToast('Firebase disconnected. Rebooting...', 'info');
      this.toggleConfigModal(false);
      
      // Reboot
      setTimeout(() => location.reload(), 1000);
    }
  }

  // Handle Form Task Add Submit
  handleTaskSubmit(e) {
    e.preventDefault();
    if (!this.taskTitleInput) return;
    const title = this.taskTitleInput.value;
    if (!title.trim()) return;

    const category = this.categorySelect ? this.categorySelect.value : 'Work';
    const dueDate = this.dateSelect ? this.dateSelect.value : 'Today';
    const important = this.drawerPriorityActive;

    // Create state object
    const createdTask = this.state.addTask(title, category, dueDate, important);
    
    // Reset Form Input and tags drawer options
    this.taskTitleInput.value = '';
    this.drawerPriorityActive = false;
    if (this.priorityBtn) {
      this.priorityBtn.classList.remove('active');
      this.priorityBtn.setAttribute('aria-pressed', 'false');
    }
    if (this.formDrawer) {
      this.formDrawer.classList.remove('expanded');
    }
    this.taskTitleInput.blur();

    // Speculative render (Only needed for local storage; Firestore callback will handle itself)
    if (!this.state.isFirebaseConnected || !this.state.currentUser) {
      this.render();
    }
    this.showToast(`Task added: "${createdTask.title}"`, 'success');
  }

  // Apply Metric counters filters
  setMetricFilter(filterValue) {
    // Toggle card visual active state
    if (this.metricCards) {
      this.metricCards.forEach(card => {
        card.classList.toggle('active', card.dataset.filter === filterValue);
      });
    }

    this.state.currentFilter = filterValue;
    this.updateHeroTitle();
    this.renderTaskList();
  }

  // Update Hero Section Title dynamically
  updateHeroTitle() {
    if (!this.mainTitle || !this.mainSubtitle || !this.filterBadge || !this.filterTypeName) return;
    let titleStr = "All Tasks";
    let subtitleStr = "Manage all your tasks in one place";

    // Format text representation based on filters
    const filter = this.state.currentFilter;
    const cat = this.state.currentCategory;

    if (cat !== 'All') {
      titleStr = `${cat} Tasks`;
      subtitleStr = `Viewing all items in folder: ${cat}`;
    } else if (filter === 'pending') {
      titleStr = "Pending Tasks";
      subtitleStr = "Important reminders you still have to do";
    } else if (filter === 'important') {
      titleStr = "Priority Tasks";
      subtitleStr = "Highly important items starred by you";
    } else if (filter === 'completed') {
      titleStr = "Completed Tasks";
      subtitleStr = "Nicely done! Look at your finished accomplishments";
    }

    this.mainTitle.textContent = titleStr;
    this.mainSubtitle.textContent = subtitleStr;

    // Toggle active badges status overlay display
    if (filter !== 'all' || cat !== 'All') {
      this.filterBadge.style.display = 'flex';
      let badgeName = '';
      if (cat !== 'All') badgeName += `📁 ${cat}`;
      if (filter !== 'all') badgeName += `${badgeName ? ' | ' : ''}⚙️ ${filter.charAt(0).toUpperCase() + filter.slice(1)}`;
      this.filterTypeName.textContent = badgeName;
    } else {
      this.filterBadge.style.display = 'none';
    }
  }

  // Clear filters
  resetAllFilters() {
    this.state.currentFilter = 'all';
    this.state.currentCategory = 'All';
    this.state.searchQuery = '';
    if (this.searchInput) this.searchInput.value = '';
    
    if (this.sidebarCategories) {
      this.sidebarCategories.querySelectorAll('li').forEach(l => l.classList.remove('active'));
      const allItem = this.sidebarCategories.querySelector('[data-cat="All"]');
      if (allItem) allItem.classList.add('active');
    }

    if (this.metricCards) {
      this.metricCards.forEach(card => {
        card.classList.toggle('active', card.dataset.filter === 'all');
      });
    }

    this.updateHeroTitle();
    this.render();
    this.showToast('All filters cleared', 'info');
  }

  // Toggles the Sidebar Drawer open/close
  toggleSidebar(isOpen) {
    if (this.sidebarOverlay) {
      this.sidebarOverlay.classList.toggle('active', isOpen);
    }
  }

  // Animate dynamic metric counter changes
  animateCountValue(element, newValue) {
    if (!element) return;
    const prevValue = parseInt(element.textContent || '0', 10);
    if (prevValue !== newValue) {
      element.textContent = newValue;
      element.classList.remove('metric-changed');
      // Trigger browser reflow to restart keyframe animation
      void element.offsetWidth;
      element.classList.add('metric-changed');
    }
  }

  // Complete Render execution
  render() {
    this.renderMetrics();
    this.renderTaskList();
  }

  // Render metric values
  renderMetrics() {
    const metrics = this.state.getMetrics();
    this.animateCountValue(this.countTotal, metrics.total);
    this.animateCountValue(this.countPending, metrics.pending);
    this.animateCountValue(this.countImportant, metrics.important);
    this.animateCountValue(this.countCompleted, metrics.completed);
  }

  // Redraw the actual task items
  renderTaskList() {
    if (!this.taskListContainer || !this.emptyState) return;
    const filteredTasks = this.state.getFilteredTasks();
    this.taskListContainer.innerHTML = '';

    if (filteredTasks.length === 0) {
      this.emptyState.style.display = 'flex';
      this.taskListContainer.style.display = 'none';
      return;
    }

    this.emptyState.style.display = 'none';
    this.taskListContainer.style.display = 'flex';

    filteredTasks.forEach(task => {
      const taskElement = this.createTaskDOMElement(task);
      this.taskListContainer.appendChild(taskElement);
    });
  }

  // Assemble absolute DOM node for individual tasks
  createTaskDOMElement(task) {
    const li = document.createElement('li');
    li.className = `task-item ${task.completed ? 'completed' : ''} ${task.important ? 'important' : ''}`;
    li.dataset.id = task.id;

    // Checkbox container element
    const checkContainer = document.createElement('div');
    checkContainer.className = 'task-checkbox-container';
    
    const checkbox = document.createElement('button');
    checkbox.className = 'custom-checkbox';
    checkbox.setAttribute('aria-label', task.completed ? 'Mark task pending' : 'Complete task');
    checkbox.innerHTML = `
      <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round">
        <polyline points="20 6 9 17 4 12"></polyline>
      </svg>
    `;
    
    checkbox.addEventListener('click', () => this.handleToggleComplete(task.id));
    checkContainer.appendChild(checkbox);

    // Info card column details
    const info = document.createElement('div');
    info.className = 'task-info';

    // Editable title element
    const title = document.createElement('h3');
    title.className = 'task-title';
    title.textContent = task.title;
    title.setAttribute('tabindex', '0');
    title.setAttribute('aria-label', 'Task description');
    
    // Inline text-edit hooks
    title.addEventListener('dblclick', () => this.enableInlineEditing(title, task.id));
    
    // Save on Enter/Blur
    title.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        title.blur();
      }
    });
    title.addEventListener('blur', () => this.saveInlineEdit(title, task.id));

    // Badges details row
    const metaRow = document.createElement('div');
    metaRow.className = 'task-meta-row';

    // Category Tag
    const catBadge = document.createElement('span');
    catBadge.className = `tag-badge badge-${task.category.toLowerCase()}`;
    catBadge.textContent = task.category;
    metaRow.appendChild(catBadge);

    // Due Date Tag
    const dateBadge = document.createElement('span');
    dateBadge.className = `tag-badge date-badge date-${task.dueDate.toLowerCase()}`;
    dateBadge.innerHTML = `
      <svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2">
        <rect x="3" y="4" width="18" height="18" rx="2" ry="2"></rect>
        <line x1="16" y1="2" x2="16" y2="6"></line>
        <line x1="8" y1="2" x2="8" y2="6"></line>
        <line x1="3" y1="10" x2="21" y2="10"></line>
      </svg>
      <span>${task.dueDate}</span>
    `;
    metaRow.appendChild(dateBadge);

    info.appendChild(title);
    info.appendChild(metaRow);

    // Action Triggers container
    const actions = document.createElement('div');
    actions.className = 'task-actions';

    // Inline edit pencil trigger
    const editBtn = document.createElement('button');
    editBtn.className = 'action-btn edit-btn';
    editBtn.setAttribute('aria-label', 'Edit task title');
    editBtn.innerHTML = `
      <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
        <path d="M12 20h9"></path>
        <path d="M16.5 3.5a2.121 2.121 0 0 1 3 3L7 19l-4 1 1-4L16.5 3.5z"></path>
      </svg>
    `;
    editBtn.addEventListener('click', () => this.enableInlineEditing(title, task.id));
    actions.appendChild(editBtn);

    // Toggle star favorite trigger
    const starBtn = document.createElement('button');
    starBtn.className = 'action-btn star-btn';
    starBtn.setAttribute('aria-label', task.important ? 'Remove priority star' : 'Mark task important');
    starBtn.innerHTML = `
      <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
        <polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"></polygon>
      </svg>
    `;
    starBtn.addEventListener('click', () => this.handleToggleImportant(task.id));
    actions.appendChild(starBtn);

    // Delete trigger
    const deleteBtn = document.createElement('button');
    deleteBtn.className = 'action-btn delete-btn';
    deleteBtn.setAttribute('aria-label', 'Delete task');
    deleteBtn.innerHTML = `
      <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
        <polyline points="3 6 5 6 21 6"></polyline>
        <path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"></path>
        <line x1="10" y1="11" x2="10" y2="17"></line>
        <line x1="14" y1="11" x2="14" y2="17"></line>
      </svg>
    `;
    deleteBtn.addEventListener('click', () => this.handleDeleteTask(task.id, li));
    actions.appendChild(deleteBtn);

    // Append all nodes
    li.appendChild(checkContainer);
    li.appendChild(info);
    li.appendChild(actions);

    return li;
  }

  // Toggle complete state trigger
  handleToggleComplete(id) {
    const updated = this.state.toggleComplete(id);
    if (updated) {
      this.showToast(updated.completed ? 'Task completed! 🎉' : 'Task marked active', 'success');
      
      // If running offline or guest mode, trigger UI redraw manually
      if (!this.state.isFirebaseConnected || !this.state.currentUser) {
        this.render();
      }
    }
  }

  // Toggle priority star trigger
  handleToggleImportant(id) {
    const updated = this.state.toggleImportant(id);
    if (updated) {
      this.showToast(updated.important ? 'Task marked important ⭐' : 'Priority removed', 'success');
      
      if (!this.state.isFirebaseConnected || !this.state.currentUser) {
        this.render();
      }
    }
  }

  // Delete task trigger with animation
  handleDeleteTask(id, taskElement) {
    if (!taskElement) return;
    
    // Play premium slide-out/fade-out animation before actual removal
    taskElement.style.transform = 'translateX(50px)';
    taskElement.style.opacity = '0';
    taskElement.style.transition = 'transform 0.35s ease, opacity 0.35s ease';
    
    setTimeout(() => {
      const deleted = this.state.deleteTask(id);
      if (deleted) {
        this.showToast(`Task deleted: "${deleted.title}"`, 'success');
        
        if (!this.state.isFirebaseConnected || !this.state.currentUser) {
          this.render();
        }
      }
    }, 350);
  }

  // Enable inline heading editing
  enableInlineEditing(titleElement, id) {
    if (!titleElement) return;
    titleElement.contentEditable = true;
    titleElement.classList.add('inline-editing');
    titleElement.focus();
    
    // Select all text inside the element
    const range = document.createRange();
    range.selectNodeContents(titleElement);
    const selection = window.getSelection();
    selection.removeAllRanges();
    selection.addRange(range);
  }

  // Save inline heading edit
  saveInlineEdit(titleElement, id) {
    if (!titleElement) return;
    titleElement.contentEditable = false;
    titleElement.classList.remove('inline-editing');
    
    const newTitle = titleElement.textContent.trim();
    const task = this.state.tasks.find(t => t.id === id);
    
    if (!task) return;
    
    if (!newTitle) {
      // Revert to original title if left empty
      titleElement.textContent = task.title;
      this.showToast('Task title cannot be empty', 'info');
      return;
    }
    
    if (newTitle !== task.title) {
      const updated = this.state.editTaskTitle(id, newTitle);
      if (updated) {
        this.showToast('Task title updated', 'success');
        
        if (!this.state.isFirebaseConnected || !this.state.currentUser) {
          this.render();
        }
      }
    }
  }

  // Create sliding Toast popup alerts safely
  showToast(message, type = 'success') {
    if (!this.toastWrapper) return;
    const toast = document.createElement('div');
    toast.className = `toast-message toast-${type}`;
    
    const icon = type === 'success' ? '✅' : 'ℹ️';
    toast.innerHTML = `
      <span>${icon}</span>
      <span>${message}</span>
    `;

    this.toastWrapper.appendChild(toast);

    // Smoothly animate toast dismissal
    setTimeout(() => {
      toast.style.opacity = '0';
      toast.style.transform = 'translateY(10px)';
      toast.style.transition = 'opacity 0.3s ease, transform 0.3s ease';
      
      setTimeout(() => {
        toast.remove();
      }, 300);
    }, 3000);
  }

  // Toggle Theme method
  toggleTheme() {
    const isDark = document.body.classList.toggle('dark-theme');
    localStorage.setItem('taskit_theme', isDark ? 'dark' : 'light');
    this.showToast(isDark ? 'Dark mode enabled 🌙' : 'Light mode enabled ☀️', 'info');
  }
}

// 3. System Bootstrap Instantiation
document.addEventListener('DOMContentLoaded', () => {
  const taskEngine = new TaskState();
  window.Taskit = new TaskitUI(taskEngine);
});
