# Chatty

## Run locally or on your LAN

Install the dependencies with `npm ci`, set `DATABASE_URL` to a PostgreSQL connection string, then run `npm start`. On Windows, `start-lan.cmd` starts the app on port 3002 by default. The Command Prompt window must remain open.

## Host Chatty

Chatty needs Node.js, PostgreSQL, and a host that supports WebSocket upgrades. Set `DATABASE_URL` in the host's environment and keep it secret.

## Deploy on cPanel with FTP

1. Ask your hosting provider whether its Node.js app feature supports WebSocket upgrades through its Apache/Passenger proxy. This app can load without that support, but live chat cannot connect.
2. Create a subdomain for Chatty, such as `chat.example.com`, so the app is mounted at the domain root.
3. In cPanel, create a Node.js app using Node 22 if available, Production mode, the subdomain, an application root outside `public_html` (for example `chatty`), and `app.js` as the startup file. Create an FTP account that can write to this application root.
4. Create a PostgreSQL database and user in cPanel if PostgreSQL is available, or use a managed PostgreSQL service. Grant the app user permission to create tables and indexes on first startup.
5. Add a `DATABASE_URL` environment variable containing the PostgreSQL connection string. Add the SSL parameters the database provider requires. Keep this value secret.
6. From PowerShell in this project folder, upload the app files over FTP:

   ```powershell
   .\deploy-ftp.ps1 -Server ftp.example.com -Username your-ftp-user -RemotePath /chatty
   ```

   The script prompts for the FTP password, then recursively clears the selected app folder and uploads the runtime files and npm lockfile. It preserves `.htaccess`, `public`, and `tmp` because the hosting system may use them. Plain FTP has no single command to remove a non-empty folder, so the script removes other contents recursively. Use a `RemotePath` such as `/chatty` relative to the FTP account's visible root, and set the FTP account root to the folder containing `chatty`. The FTP account needs permission to list and delete items as well as upload files. A filesystem path such as `/home/account/chatty` usually is not valid unless the FTP account exposes it that way. Plain FTP does not encrypt the password or files in transit; use it only if that is the protocol your host supports and you accept this exposure.
7. In cPanel, run the dependency install/rebuild action and restart the Node.js app. Keep the build command as `npm ci --omit=dev` and the startup command as `node app.js`. Open the subdomain over HTTPS and confirm the page shows Connected. Chatty creates its tables and index on startup.

If the cPanel interface calls this feature “Application Manager,” register the Node app against the subdomain and use `app.js` as the startup file. cPanel’s Passenger integration manages the listener port, so do not open a separate public port.

Message history, user names, and private-chat contacts are stored in PostgreSQL. Live presence and WebSocket delivery still run in process memory, so ask the provider to run one app process without load balancing. If they cannot, the app needs shared pub/sub before multi-process hosting.

## Current hosting limits

Names are not authenticated, so this is suitable for a trusted group or prototype rather than sensitive conversations. PostgreSQL saves messages but does not add authentication or protect users from name impersonation.
