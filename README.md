# Chatty

## Run locally or on your LAN

With Docker Compose installed, run `docker compose up --build`. It starts Chatty and a PostgreSQL database with a persistent volume. Open `http://localhost:3000` on this computer, or `http://<host-lan-ip>:3000` from another device on the same network. Stop the app with `docker compose down`.

For a direct Node.js start, set `DATABASE_URL` to a PostgreSQL connection string first, then run `start-lan.cmd` on Windows. The Command Prompt window must remain open.

## Host Chatty

The project includes a Docker image and Compose file. On a machine with Docker Compose installed, run:

```sh
docker compose up --build -d
```

Compose starts Chatty and a PostgreSQL 17 database with a persistent Docker volume. Chatty listens on port 3000. Set `CHAT_PORT` to choose another host port, for example `CHAT_PORT=8080 docker compose up --build -d`. To stop the containers, run `docker compose down`; the database volume remains.

For a hosted container platform, deploy this folder using its Dockerfile build option. Configure the service as a web service, allow WebSocket upgrades, and set `DATABASE_URL` to a PostgreSQL instance. The platform can provide `PORT`; the server binds to `0.0.0.0` and uses `wss:` automatically when the public page is HTTPS.

## Deploy on cPanel

1. Ask your hosting provider whether its Node.js app feature supports WebSocket upgrades through its Apache/Passenger proxy. This app can load without that support, but live chat cannot connect.
2. Create a subdomain for Chatty, such as `chat.example.com`, so the app is mounted at the domain root.
3. In cPanel, create a Node.js app using Node 22 if available, Production mode, the subdomain, an application root outside `public_html` (for example `chatty`), and `app.js` as the startup file.
4. Create a PostgreSQL database and user in cPanel if PostgreSQL is available, or use a managed PostgreSQL service. Grant the app user permission to create tables and indexes on first startup.
5. Upload `app.js`, `server.js`, `schema.sql`, `client.js`, `index.html`, `styles.css`, and `package.json` into the application root. Install dependencies with the cPanel NPM install action or `npm install --omit=dev` in the app environment.
6. Add a `DATABASE_URL` environment variable containing the PostgreSQL connection string. Add the SSL parameters the database provider requires. Keep this value secret.
7. Start or restart the app from the Node.js app interface. Open the subdomain over HTTPS and confirm the page shows Connected. HTTPS makes the browser use secure WebSockets automatically. Chatty creates its tables and index on startup.

If the cPanel interface calls this feature “Application Manager,” register the Node app against the subdomain and use `app.js` as the startup file. cPanel’s Passenger integration manages the listener port, so do not open a separate public port.

Message history, user names, and private-chat contacts are stored in PostgreSQL. Live presence and WebSocket delivery still run in process memory, so ask the provider to run one app process without load balancing. If they cannot, the app needs shared pub/sub before multi-process hosting.

## Current hosting limits

Names are not authenticated, so this is suitable for a trusted group or prototype rather than sensitive conversations. PostgreSQL saves messages but does not add authentication or protect users from name impersonation.
