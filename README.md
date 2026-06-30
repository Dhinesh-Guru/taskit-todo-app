# 🌟 Antigravity To-Do (TaskIt)

Antigravity To-Do (TaskIt) is a premium, high-fidelity to-do application designed with modern aesthetics (glassmorphism, smooth micro-animations, curated harmonious HSL color palettes, and responsive layouts). It operates seamlessly in both local offline mode and synchronized cloud mode.

---

## ✨ Features

- **Premium UI & Modern Aesthetics**: 
  - Styled with the modern **Plus Jakarta Sans** typography.
  - Smooth glassmorphism overlays and CSS transitions.
  - Responsive layouts optimized for desktop, tablet, and mobile browsers.
  - Slide-out animations for task deletion and smooth state transitions.
- **Dynamic Metrics Dashboard**:
  - Interactive grid showing counts for **Total**, **Pending**, **Important**, and **Completed** tasks.
  - Clickable metrics cards that dynamically filter the active task list.
- **Comprehensive Task Creation Drawer**:
  - **Title Input**: Quick creation with automatic focus expansion.
  - **Category Folders**: Organize tasks under Work 💼, Personal 🏠, Health 🧘, Shopping 🛍️, Finance 💳, or Other ✨.
  - **Due Date Scheduling**: Set milestones for Today 📅, Tomorrow 🕒, Upcoming 🗓️, or Someday 💤.
  - **Priority Marking**: Toggle the importance flag directly during task creation.
- **Live Search & Sidebar Filters**:
  - Instant character-by-character filter that scans both titles and categories.
  - Sidebar category explorer for focused task management.
- **Dual Persistence Engines**:
  - **Offline-First Mode**: Uses browser `localStorage` and `sessionStorage` fallback with seeded starter tasks.
  - **Real-Time Firebase Sync**: Syncs tasks instantly across devices using Firebase Authentication and Realtime Database.
- **Dark/Light Mode**:
  - Integrated theme engine with system memory persistence.
  - Built-in Flash of Unstyled Content (FOUC) prevention script in `index.html`.
- **Integrated Toast System**:
  - High-fidelity visual toasts for user actions (task additions, completions, deletions, errors, and auth updates).

---

## 🛠️ Technology Stack

- **Core**: HTML5, Vanilla CSS3 (Custom Properties / HSL tokens), Modern JavaScript (ES6 Classes)
- **Database/Auth**: Firebase Web SDK compat (Auth + Realtime Database)
- **Testing**: [Vitest](https://vitest.dev/) + `jsdom` (simulates browser environments)
- **Dev Tooling**: `serve` (lightweight static server)

---

## 📂 Project Structure

```
├── .gitignore
├── app.js                 # State manager, event listeners, and UI controller
├── firebase-config.js     # Firebase SDK configuration credentials
├── index.html             # UI layout and structure
├── package.json           # Node configuration and scripts
├── style.css              # Styling tokens, responsive queries, and animations
├── vitest.config.js       # Configuration file for Vitest
└── tests/
    └── todo.test.js       # Dynamic integration & unit tests
```

---

## 🚀 Setup & Getting Started

### Prerequisites

Make sure you have [Node.js](https://nodejs.org/) installed on your machine.

### Installation

1. Clone or download this project to your local directory.
2. Navigate into the directory and install developer dependencies:
   ```bash
   npm install
   ```

### Running Locally

To run the application locally on a development server:
```bash
npm start
```
This command serves the static files. Access the application in your browser by visiting the URL shown in your console (usually `http://localhost:3000` or `http://localhost:5000`).

---

## ☁️ Firebase Cloud Sync Integration (Optional)

TaskIt will default to **Offline Mode (Local Storage)** automatically. If you want to enable real-time cloud backup and cross-device sync:

1. Create a project in the [Firebase Console](https://console.firebase.google.com/).
2. Register a new **Web App** in your project settings.
3. Enable **Email/Password** and/or **Google** authentication providers:
   - Go to *Authentication* > *Sign-in method* > *Add new provider*.
4. Enable **Realtime Database**:
   - Go to *Realtime Database* > *Create Database*.
   - Configure security rules to allow authenticated read/writes under the users directory:
     ```json
     {
       "rules": {
         "users": {
           "$uid": {
             ".read": "$uid === auth.uid",
             ".write": "$uid === auth.uid"
           }
         }
       }
     }
     ```
5. Apply your configuration:
   - **Method A**: Paste your Web configuration block into `firebase-config.js`:
     ```javascript
     window.firebaseConfig = {
       apiKey: "YOUR_API_KEY",
       authDomain: "YOUR_AUTH_DOMAIN",
       projectId: "YOUR_PROJECT_ID",
       storageBucket: "YOUR_STORAGE_BUCKET",
       messagingSenderId: "YOUR_MESSAGING_SENDER_ID",
       appId: "YOUR_APP_ID"
     };
     ```
   - **Method B**: Launch the app, click the **Settings Gear (⚙️)** in the top navigation bar, paste your Firebase config JSON directly into the input field, and click **Save & Connect**.

---

## 🧪 Running Tests

The project includes a robust test suite written in **Vitest** that covers unit logic, Firebase operations, and integration UI/DOM workflows.

### Run tests once:
```bash
npm test
```

### Run tests in interactive watch mode:
```bash
npm run test:watch
```

### Check code coverage:
```bash
npm run test:coverage
```

The tests cover:
- State seeding and local storage persistence fallbacks.
- State mutation functions (`addTask`, `deleteTask`, `toggleComplete`, `toggleImportant`, `editTaskTitle`).
- Search filtering, category filters, and metrics calculations.
- Firebase Auth lifecycle mappings and simulated cloud DB sync updates.
- UI DOM workflows (form submissions, theme toggles, checkboxes, category selection, configuration updates).
