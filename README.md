# ARCHVIZ — Railway deployment

## Files
- `index.html` — ARCHVIZ editor and read-only viewer.
- `server.js` — static web server, share API, and binary asset storage.
- `package.json` — Railway start configuration.

## Deploy to Railway
1. Put all three files in the **root** of the GitHub repository (same level).
2. Connect the repository to a Railway service.
3. In Railway Build settings, choose **Server** (not Static Website). Leave Build command empty and set Start command to `npm start`.
4. Add a Railway **Volume** mounted at `/data`.
5. Add variable `DATA_DIR=/data`.
6. Deploy, then open the generated Railway domain.
7. Check `https://YOUR-DOMAIN/health`; it should return `{"ok":true,"service":"ARCHVIZ"}`.

The `/data` volume is important: it preserves share records and uploaded project assets across deployments/restarts. Without it, data may be lost when Railway replaces the container.

## Create a view-only link
1. Open ARCHVIZ and open the project to share.
2. Click **تحديث رابط العرض**.
3. Copy the URL shown in the status message and send it to staff.
4. The link opens presentation mode. Viewers can navigate the camera, but the editor panels and editing tools are hidden.
5. Click **إلغاء رابط العرض** to revoke it. Clicking **تحديث رابط العرض** again updates the same link.

The share URL is a bearer link: anyone who receives it can view the project. Do not post it publicly if the project is confidential. Revoking the link disables future access. A viewer can still take screenshots or record their screen; browser-only controls cannot prevent that.

## Storage
- Share snapshots: `/data/shares/`
- Uploaded GLB, photos, sky and other binary assets: `/data/blobs/`

Set an appropriate Railway volume size for the projects you intend to share.
