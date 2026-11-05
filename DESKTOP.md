# Daftar desktop

## Duress and recovery

Open **Manage data → Security → Duress password & recovery** while unlocked normally. Verify your current password to set a different duress password or generate a recovery code. Save the recovery code securely outside the notebook. **Forgot Password?** uses this code; there is no email reset service. Successful recovery consumes the code, resets the password, disables duress and locks the app. Configure a new recovery code after unlocking again.

The duress password opens a separate encrypted empty workspace. This isolates application access to real data; it does not hide the existence of real vault files from someone inspecting your computer. Exported backups omit security configuration, and restoring one clears that configuration. Existing backup files retain their original passwords.

See [IMPLEMENTATION.md](IMPLEMENTATION.md) for migration details, new features, security boundaries and test results.

Running **Desktop.bat** creates or updates a **Daftar** shortcut on your Windows desktop, then opens the app. Later you can launch it directly from that icon. If you move the project folder, run **Desktop.bat** again to update the shortcut. The shortcut uses the executable's current icon.

Open **Desktop.bat**. When a packaged build exists it launches `release\daftar-v1.2\Daftar-win32-x64\Daftar.exe`; otherwise it starts the development desktop app.

Your data is saved automatically as an **encrypted file**:

```text
%USERPROFILE%\DaftarData\vault.json
%USERPROFILE%\DaftarData\vault.previous.json
```

On another Windows account the folder is `<your user folder>\DaftarData`. The folder is created on first launch. You can see its exact path and open it from **Manage data → Open data folder**. The previous file contains the prior successful save; it is a recovery copy, not a replacement for backups on another drive.

Closing the app, restarting Windows, or clearing Chrome/Edge browsing data does not delete this desktop vault. Keep the password: the file is still encrypted and cannot be unlocked without it. Do not delete the DaftarData folder when updating the program.

## Move your existing browser data

1. Open your original browser app at the same address you used before and unlock it.
2. Click **Backup / نسخة احتياطية** to download the encrypted JSON file.
3. Open the desktop app. On the welcome screen click **Restore a backup / استعادة نسخة احتياطية**.
4. Select the backup and enter its original password. Confirm the restore, then unlock with that password.

The browser and desktop notebooks are separate and do not synchronize. Restoring replaces the destination notebook, so export it first if it already contains information you need.

## Build and development

Requires Node.js 22.12+ for development:

```powershell
npm install
npm start
npm run package
```

`npm run package` produces `release\daftar-v1.2\Daftar-win32-x64\Daftar.exe`. Keep the entire `Daftar-win32-x64` folder together; the exe depends on the files next to it. You can move that folder elsewhere and create a Windows shortcut to the exe. End users do not need Python or Node.js for the packaged build. This is an unsigned portable build, not an installer.

The packager includes only app source, not your Notepad files or encrypted vault. During development the app can import the original files from the project’s parent folder. In the packaged build use a browser backup or the manual Notepad importer.

File storage lives in `desktop/storage.cjs`. `desktop/main.cjs` owns file access and exposes a small isolated preload API to the existing UI. Writes are serialized, flushed to a temporary file, and renamed into place; only encrypted envelopes reach disk. Browser mode continues using its existing localStorage. The desktop implementation follows Electron’s [isolated IPC pattern](https://www.electronjs.org/docs/latest/tutorial/ipc).

Tests: `npm test`; real desktop integration: `.\node_modules\electron\dist\electron.exe desktop/integration.test.cjs`.
