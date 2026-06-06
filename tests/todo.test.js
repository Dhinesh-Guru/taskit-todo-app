import fs from 'fs';
import path from 'path';
import { beforeEach, afterEach, describe, it, expect, vi } from 'vitest';

// Read index.html and app.js contents
const html = fs.readFileSync(path.resolve(__dirname, '../index.html'), 'utf8');
const appJsSource = fs.readFileSync(path.resolve(__dirname, '../app.js'), 'utf8');

// Bind classes to window object so we can access them in tests
const scriptContent = appJsSource + '\nwindow.TaskState = TaskState;\nwindow.TaskitUI = TaskitUI;';

// Execute the app script globally once to define the classes and register the DOM listener
const runScript = new Function(scriptContent);
runScript();

// Mock location reload, confirm, and alert
Object.defineProperty(window, 'location', {
  value: {
    reload: vi.fn(),
  },
  writable: true,
});
window.alert = vi.fn();
window.confirm = vi.fn().mockReturnValue(true);

// Mock Firebase SDK structure
const mockFirebase = {
  initializeApp: vi.fn().mockReturnValue({}),
  auth: vi.fn().mockReturnValue({
    onAuthStateChanged: vi.fn((callback) => {
      mockFirebase.auth.stateCallback = callback;
      callback(null); // start as logged out
    }),
    signInWithEmailAndPassword: vi.fn().mockResolvedValue({ user: { email: 'test@example.com' } }),
    createUserWithEmailAndPassword: vi.fn().mockResolvedValue({ user: { email: 'test@example.com' } }),
    signOut: vi.fn().mockResolvedValue({}),
  }),
  database: vi.fn().mockReturnValue({
    ref: vi.fn().mockReturnValue({
      on: vi.fn((event, callback) => {
        mockFirebase.database.valueCallback = callback;
      }),
      off: vi.fn(),
      set: vi.fn().mockResolvedValue({}),
      update: vi.fn().mockResolvedValue({}),
      remove: vi.fn().mockResolvedValue({}),
    }),
  }),
};

// Expose mock firebase in the global window context
window.firebase = mockFirebase;

describe('TaskState (Unit Tests)', () => {
  let state;

  beforeEach(() => {
    localStorage.clear();
    sessionStorage.clear();
    window.firebaseConfig = null; // start offline
    state = new window.TaskState();
  });

  it('should seed default tasks when localStorage is empty', () => {
    expect(state.tasks).toHaveLength(5);
    expect(state.tasks[0].title).toBe('Complete project proposal');
    expect(state.tasks[4].title).toBe('Buy groceries');
  });

  it('should load tasks from localStorage if they exist', () => {
    const customTasks = [
      { id: 'custom-1', title: 'Custom Task', category: 'Personal', dueDate: 'Today', completed: false, important: false, createdAt: Date.now() }
    ];
    localStorage.setItem('taskit_app_state', JSON.stringify(customTasks));
    
    // Re-instantiate
    const newState = new window.TaskState();
    expect(newState.tasks).toHaveLength(1);
    expect(newState.tasks[0].title).toBe('Custom Task');
  });

  it('should add a task offline and save it to localStorage', () => {
    const newTask = state.addTask('New Offline Task', 'Personal', 'Tomorrow', true);
    
    expect(newTask.title).toBe('New Offline Task');
    expect(newTask.category).toBe('Personal');
    expect(newTask.dueDate).toBe('Tomorrow');
    expect(newTask.important).toBe(true);
    expect(newTask.completed).toBe(false);
    expect(state.tasks[0]).toEqual(newTask);

    const saved = JSON.parse(localStorage.getItem('taskit_app_state'));
    expect(saved[0].title).toBe('New Offline Task');
  });

  it('should delete a task offline and update localStorage', () => {
    const initialLength = state.tasks.length;
    const deleted = state.deleteTask('task-1');

    expect(deleted.id).toBe('task-1');
    expect(state.tasks).toHaveLength(initialLength - 1);
    expect(state.tasks.find(t => t.id === 'task-1')).toBeUndefined();

    const saved = JSON.parse(localStorage.getItem('taskit_app_state'));
    expect(saved.find(t => t.id === 'task-1')).toBeUndefined();
  });

  it('should return null when trying to delete a non-existent task', () => {
    const result = state.deleteTask('non-existent');
    expect(result).toBeNull();
  });

  it('should toggle complete status offline and save to localStorage', () => {
    const task = state.tasks.find(t => t.id === 'task-1');
    expect(task.completed).toBe(false);

    state.toggleComplete('task-1');
    expect(task.completed).toBe(true);

    const saved = JSON.parse(localStorage.getItem('taskit_app_state'));
    expect(saved.find(t => t.id === 'task-1').completed).toBe(true);

    state.toggleComplete('task-1');
    expect(task.completed).toBe(false);
  });

  it('should toggle important status offline and save to localStorage', () => {
    const task = state.tasks.find(t => t.id === 'task-2');
    expect(task.important).toBe(false);

    state.toggleImportant('task-2');
    expect(task.important).toBe(true);

    const saved = JSON.parse(localStorage.getItem('taskit_app_state'));
    expect(saved.find(t => t.id === 'task-2').important).toBe(true);
  });

  it('should edit task title offline and save to localStorage', () => {
    const task = state.tasks.find(t => t.id === 'task-1');
    expect(task.title).toBe('Complete project proposal');

    state.editTaskTitle('task-1', '  New Proposal Title  ');
    expect(task.title).toBe('New Proposal Title');

    const saved = JSON.parse(localStorage.getItem('taskit_app_state'));
    expect(saved.find(t => t.id === 'task-1').title).toBe('New Proposal Title');
  });

  it('should return null when trying to edit title of a non-existent task or empty title', () => {
    expect(state.editTaskTitle('non-existent', 'New Title')).toBeNull();
    expect(state.editTaskTitle('task-1', '   ')).toBeNull();
  });

  it('should calculate metrics correctly', () => {
    const metrics = state.getMetrics();
    expect(metrics.total).toBe(5);
    expect(metrics.pending).toBe(4); // 4 completed=false tasks
    expect(metrics.important).toBe(3); // task-1, task-4, task-5 are important
    expect(metrics.completed).toBe(1); // task-3 is completed
  });

  it('should filter tasks correctly', () => {
    // 1. Metric filter
    state.currentFilter = 'pending';
    expect(state.getFilteredTasks()).toHaveLength(4);

    state.currentFilter = 'completed';
    expect(state.getFilteredTasks()).toHaveLength(1);

    state.currentFilter = 'important';
    expect(state.getFilteredTasks()).toHaveLength(3);

    // Reset metric filter
    state.currentFilter = 'all';

    // 2. Category filter
    state.currentCategory = 'Work';
    expect(state.getFilteredTasks()).toHaveLength(3);

    state.currentCategory = 'Health';
    expect(state.getFilteredTasks()).toHaveLength(1);

    state.currentCategory = 'All';

    // 3. Search query filter
    state.searchQuery = 'meeting';
    expect(state.getFilteredTasks()).toHaveLength(1);
    expect(state.getFilteredTasks()[0].title).toBe('Schedule team meeting');
  });
});

describe('TaskState (Firebase Sync Tests)', () => {
  let state;

  beforeEach(() => {
    localStorage.clear();
    sessionStorage.clear();
    window.firebaseConfig = { apiKey: 'test-api-key', projectId: 'test-project' };
    vi.clearAllMocks();
    state = new window.TaskState();
  });

  it('should initialize firebase if config is provided', () => {
    expect(state.isFirebaseConnected).toBe(true);
    expect(mockFirebase.initializeApp).toHaveBeenCalledWith(window.firebaseConfig);
  });

  it('should push tasks to cloud database when adding tasks online', () => {
    state.currentUser = { uid: 'user-123', email: 'test@example.com' };
    state.addTask('Online Task', 'Work', 'Today', false);

    expect(mockFirebase.database().ref).toHaveBeenCalledWith(expect.stringContaining('users/user-123/tasks/'));
  });

  it('should update cloud database when completing tasks online', () => {
    state.currentUser = { uid: 'user-123', email: 'test@example.com' };
    // Add in local list to toggle
    const task = { id: 'task-online-1', title: 'Task', completed: false, important: false, createdAt: Date.now() };
    state.tasks.push(task);

    state.toggleComplete('task-online-1');
    expect(mockFirebase.database().ref).toHaveBeenCalledWith('users/user-123/tasks/task-online-1');
  });

  it('should remove tasks from cloud database when deleting online', () => {
    state.currentUser = { uid: 'user-123', email: 'test@example.com' };
    const task = { id: 'task-online-2', title: 'Task', completed: false, important: false, createdAt: Date.now() };
    state.tasks.push(task);

    state.deleteTask('task-online-2');
    expect(mockFirebase.database().ref).toHaveBeenCalledWith('users/user-123/tasks/task-online-2');
  });
});

describe('TaskitUI (Integration & DOM Tests)', () => {
  let state;
  let ui;

  beforeEach(() => {
    localStorage.clear();
    sessionStorage.clear();
    window.firebaseConfig = null; // offline fallback
    document.documentElement.innerHTML = html;

    state = new window.TaskState();
    ui = new window.TaskitUI(state);
  });

  it('should render correct number of tasks initially', () => {
    const listItems = document.querySelectorAll('#task-list-container .task-item');
    expect(listItems).toHaveLength(5);
  });

  it('should show correct initial metric counts on UI', () => {
    expect(document.getElementById('count-total').textContent).toBe('5');
    expect(document.getElementById('count-pending').textContent).toBe('4');
    expect(document.getElementById('count-important').textContent).toBe('3');
    expect(document.getElementById('count-completed').textContent).toBe('1');
  });

  it('should add a task via the form submission', () => {
    const titleInput = document.getElementById('task-title-input');
    const categorySelect = document.getElementById('category-select');
    const dateSelect = document.getElementById('date-select');
    const priorityBtn = document.getElementById('priority-toggle-btn');
    const form = document.getElementById('task-form');

    // Simulate inputting task details
    titleInput.value = 'Learn Integrations';
    categorySelect.value = 'Personal';
    dateSelect.value = 'Upcoming';
    
    // Simulate setting priority
    priorityBtn.click(); // will toggle drawerPriorityActive to true
    
    // Submit form
    form.dispatchEvent(new window.Event('submit'));

    // Check DOM updates
    const listItems = document.querySelectorAll('#task-list-container .task-item');
    expect(listItems).toHaveLength(6);
    
    const firstTaskEl = listItems[0];
    expect(firstTaskEl.querySelector('.task-title').textContent).toBe('Learn Integrations');
    expect(firstTaskEl.classList.contains('important')).toBe(true);
    expect(firstTaskEl.querySelector('.tag-badge').textContent).toBe('Personal');
    
    // Check form reset
    expect(titleInput.value).toBe('');
    expect(priorityBtn.classList.contains('active')).toBe(false);
    
    // Check metric update
    expect(document.getElementById('count-total').textContent).toBe('6');

    // Check toast notification is appended
    const toasts = document.querySelectorAll('#toast-wrapper .toast-message');
    expect(toasts.length).toBeGreaterThan(0);
    expect(toasts[0].textContent).toContain('Task added');
  });

  it('should complete a task on checkbox click', () => {
    const firstCheckbox = document.querySelector('#task-list-container .task-item .custom-checkbox');
    const firstTaskEl = document.querySelector('#task-list-container .task-item');
    
    expect(firstTaskEl.classList.contains('completed')).toBe(false);
    
    firstCheckbox.click();
    
    const updatedFirstTaskEl = document.querySelector('#task-list-container .task-item');
    expect(updatedFirstTaskEl.classList.contains('completed')).toBe(true);
    expect(document.getElementById('count-completed').textContent).toBe('2');
  });

  it('should toggle priority star on star button click', () => {
    const starBtn = document.querySelector('#task-list-container .task-item .star-btn');
    const firstTaskEl = document.querySelector('#task-list-container .task-item');
    
    expect(firstTaskEl.classList.contains('important')).toBe(true);
    
    starBtn.click();
    
    const updatedFirstTaskEl = document.querySelector('#task-list-container .task-item');
    expect(updatedFirstTaskEl.classList.contains('important')).toBe(false);
    expect(document.getElementById('count-important').textContent).toBe('2');
  });

  it('should delete a task with slide animation delay', () => {
    vi.useFakeTimers();
    const deleteBtn = document.querySelector('#task-list-container .task-item .delete-btn');
    const initialTasksCount = document.querySelectorAll('#task-list-container .task-item').length;
    
    deleteBtn.click();
    
    // Check list length hasn't updated yet (animation timer in progress)
    expect(document.querySelectorAll('#task-list-container .task-item')).toHaveLength(initialTasksCount);
    
    // Advance timers past 350ms animation duration
    vi.advanceTimersByTime(350);
    
    // Check task is now deleted
    expect(document.querySelectorAll('#task-list-container .task-item')).toHaveLength(initialTasksCount - 1);
    expect(document.getElementById('count-total').textContent).toBe((initialTasksCount - 1).toString());
    
    vi.useRealTimers();
  });

  it('should perform live filtering when typing in search input', () => {
    const searchInput = document.getElementById('search-input');
    
    searchInput.value = 'groceries';
    searchInput.dispatchEvent(new window.Event('input'));
    
    const visibleItems = document.querySelectorAll('#task-list-container .task-item');
    expect(visibleItems).toHaveLength(1);
    expect(visibleItems[0].querySelector('.task-title').textContent).toBe('Buy groceries');
  });

  it('should filter by category when sidebar item clicked', () => {
    const shoppingCatItem = document.querySelector('#sidebar-categories li[data-cat="Shopping"]');
    
    shoppingCatItem.click();
    
    const visibleItems = document.querySelectorAll('#task-list-container .task-item');
    expect(visibleItems).toHaveLength(1);
    expect(visibleItems[0].querySelector('.task-title').textContent).toBe('Buy groceries');
    
    expect(document.getElementById('main-title').textContent).toBe('Shopping Tasks');
  });

  it('should clear all filters when clear filters button clicked', () => {
    const searchInput = document.getElementById('search-input');
    searchInput.value = 'gym';
    searchInput.dispatchEvent(new window.Event('input'));
    
    expect(document.querySelectorAll('#task-list-container .task-item')).toHaveLength(1);
    
    const clearBtn = document.getElementById('clear-filter-btn');
    clearBtn.click();
    
    expect(document.querySelectorAll('#task-list-container .task-item')).toHaveLength(5);
    expect(searchInput.value).toBe('');
  });

  it('should toggle dark/light theme on theme button click', () => {
    const themeBtn = document.getElementById('theme-toggle');
    
    expect(document.body.classList.contains('dark-theme')).toBe(false);
    
    themeBtn.click();
    expect(document.body.classList.contains('dark-theme')).toBe(true);
    expect(localStorage.getItem('taskit_theme')).toBe('dark');
    
    themeBtn.click();
    expect(document.body.classList.contains('dark-theme')).toBe(false);
    expect(localStorage.getItem('taskit_theme')).toBe('light');
  });

  it('should handle offline stay request', () => {
    const offlineBtn = document.getElementById('auth-offline-btn');
    const authOverlay = document.getElementById('auth-screen');
    
    authOverlay.style.display = 'flex';
    offlineBtn.click();
    
    expect(authOverlay.style.display).toBe('none');
    expect(sessionStorage.getItem('taskit_stay_offline')).toBe('true');
  });

  it('should open and close config settings modal', () => {
    const configTrigger = document.getElementById('config-trigger');
    const configModal = document.getElementById('config-modal');
    const closeModalBtn = document.getElementById('close-config-modal-btn');
    
    expect(configModal.style.display).toBe('none');
    
    configTrigger.click();
    expect(configModal.style.display).toBe('flex');
    
    closeModalBtn.click();
    expect(configModal.style.display).toBe('none');
  });

  it('should save config keys when pasting Firebase config', () => {
    vi.useFakeTimers();
    const configTrigger = document.getElementById('config-trigger');
    const saveBtn = document.getElementById('save-config-btn');
    const pasteArea = document.getElementById('config-paste-area');
    
    configTrigger.click();
    
    pasteArea.value = JSON.stringify({
      apiKey: 'new-key',
      authDomain: 'domain.firebaseapp.com',
      projectId: 'new-project',
      storageBucket: 'domain.appspot.com',
      messagingSenderId: '1234',
      appId: '1234'
    });
    
    saveBtn.click();
    
    // Advance timers by 1000ms to allow local location.reload call to trigger
    vi.advanceTimersByTime(1000);
    
    const saved = JSON.parse(localStorage.getItem('taskit_firebase_config'));
    expect(saved.apiKey).toBe('new-key');
    expect(saved.projectId).toBe('new-project');
    expect(window.location.reload).toHaveBeenCalled();
    vi.useRealTimers();
  });
});
