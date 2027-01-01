const DRIVE_SCOPE = "https://www.googleapis.com/auth/drive.file";
const BACKUP_FOLDER_NAME = "FriendCheck Backups";
const BACKUP_FILE_NAME = "FriendCheck-backup.fcb";
const RESUMABLE_UPLOAD_THRESHOLD = 5 * 1024 * 1024;

interface GoogleTokenResponse {
  access_token?: string;
  error?: string;
  error_description?: string;
}

interface GoogleDriveFile {
  id: string;
  name: string;
  modifiedTime?: string;
  size?: string;
}

function getGoogleClientId(): string {
  const clientId = import.meta.env.VITE_GOOGLE_CLIENT_ID?.trim();
  if (!clientId) {
    throw new Error(
      "Google Drive backup is not configured yet. Add the FriendCheck Google OAuth client ID to the Development environment.",
    );
  }
  return clientId;
}

/** Must be called directly from a user action; GIS tokens are intentionally not persisted. */
export function requestGoogleDriveAccessToken(): Promise<string> {
  getGoogleClientId();
  const oauth = window.google?.accounts?.oauth2;
  if (!oauth) {
    throw new Error(
      "Google Identity Services did not load. Check your connection and retry.",
    );
  }

  return new Promise((resolve, reject) => {
    const client = oauth.initTokenClient({
      client_id: getGoogleClientId(),
      scope: DRIVE_SCOPE,
      callback: (response: GoogleTokenResponse) => {
        if (response.error || !response.access_token) {
          reject(
            new Error(
              response.error_description ||
                response.error ||
                "Google authorization was not completed.",
            ),
          );
          return;
        }
        resolve(response.access_token);
      },
      error_callback: (error: { type?: string; message?: string }) => {
        reject(
          new Error(
            error.message || error.type || "Google authorization failed.",
          ),
        );
      },
    });
    client.requestAccessToken();
  });
}

async function driveRequest<T>(
  token: string,
  url: string,
  init: RequestInit = {},
): Promise<T> {
  const headers = new Headers(init.headers);
  headers.set("Authorization", `Bearer ${token}`);
  const response = await fetch(url, { ...init, headers });
  if (!response.ok) {
    const data = (await response.json().catch(() => ({}))) as {
      error?: { message?: string };
    };
    throw new Error(
      data.error?.message ||
        `Google Drive request failed (${response.status}).`,
    );
  }
  return response.json() as Promise<T>;
}

async function getOrCreateBackupFolder(token: string): Promise<string> {
  const query = [
    "name = 'FriendCheck Backups'",
    "mimeType = 'application/vnd.google-apps.folder'",
    "trashed = false",
  ].join(" and ");
  const found = await driveRequest<{ files: GoogleDriveFile[] }>(
    token,
    `https://www.googleapis.com/drive/v3/files?q=${encodeURIComponent(query)}&pageSize=1&fields=files(id,name)`,
  );
  if (found.files[0]?.id) return found.files[0].id;

  const created = await driveRequest<GoogleDriveFile>(
    token,
    "https://www.googleapis.com/drive/v3/files?fields=id,name",
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        name: BACKUP_FOLDER_NAME,
        mimeType: "application/vnd.google-apps.folder",
      }),
    },
  );
  return created.id;
}

async function findBackupFile(
  token: string,
  folderId: string,
): Promise<GoogleDriveFile | null> {
  const query = [
    `'${folderId}' in parents`,
    `name = '${BACKUP_FILE_NAME}'`,
    "trashed = false",
  ].join(" and ");
  const result = await driveRequest<{ files: GoogleDriveFile[] }>(
    token,
    `https://www.googleapis.com/drive/v3/files?q=${encodeURIComponent(query)}&pageSize=1&orderBy=modifiedTime desc&fields=files(id,name,modifiedTime,size)`,
  );
  return result.files[0] ?? null;
}

async function uploadResumable(
  token: string,
  fileId: string | null,
  metadata: Record<string, unknown>,
  content: Blob,
): Promise<GoogleDriveFile> {
  const endpoint = fileId
    ? `https://www.googleapis.com/upload/drive/v3/files/${encodeURIComponent(fileId)}?uploadType=resumable&fields=id,name,modifiedTime,size`
    : "https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable&fields=id,name,modifiedTime,size";
  const init = await fetch(endpoint, {
    method: fileId ? "PATCH" : "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json; charset=UTF-8",
      "X-Upload-Content-Type": "application/json",
      "X-Upload-Content-Length": String(content.size),
    },
    body: JSON.stringify(metadata),
  });
  if (!init.ok) {
    throw new Error(`Could not start Google Drive upload (${init.status}).`);
  }
  const uploadUrl = init.headers.get("Location");
  if (!uploadUrl)
    throw new Error("Google Drive did not return a resumable upload URL.");

  const uploaded = await fetch(uploadUrl, {
    method: "PUT",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    },
    body: content,
  });
  if (!uploaded.ok) {
    throw new Error(
      `Google Drive upload failed (${uploaded.status}). Retry the backup.`,
    );
  }
  return uploaded.json() as Promise<GoogleDriveFile>;
}

export async function uploadCreatorSpaceBackupToDrive(
  token: string,
  encryptedBackup: unknown,
): Promise<{ modifiedTime: string; fileName: string }> {
  const folderId = await getOrCreateBackupFolder(token);
  const existing = await findBackupFile(token, folderId);
  const content = new Blob([JSON.stringify(encryptedBackup)], {
    type: "application/json",
  });
  const metadata = existing
    ? { name: BACKUP_FILE_NAME }
    : {
        name: BACKUP_FILE_NAME,
        mimeType: "application/json",
        parents: [folderId],
      };

  let saved: GoogleDriveFile;
  if (content.size > RESUMABLE_UPLOAD_THRESHOLD) {
    saved = await uploadResumable(
      token,
      existing?.id ?? null,
      metadata,
      content,
    );
  } else if (existing?.id) {
    saved = await driveRequest<GoogleDriveFile>(
      token,
      `https://www.googleapis.com/upload/drive/v3/files/${encodeURIComponent(existing.id)}?uploadType=media&fields=id,name,modifiedTime,size`,
      {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: content,
      },
    );
  } else {
    const boundary = `friendcheck_${crypto.randomUUID().replaceAll("-", "")}`;
    const multipart =
      `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n` +
      `${JSON.stringify(metadata)}\r\n--${boundary}\r\nContent-Type: application/json\r\n\r\n` +
      `${await content.text()}\r\n--${boundary}--`;
    saved = await driveRequest<GoogleDriveFile>(
      token,
      "https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id,name,modifiedTime,size",
      {
        method: "POST",
        headers: { "Content-Type": `multipart/related; boundary=${boundary}` },
        body: multipart,
      },
    );
  }

  return {
    modifiedTime: saved.modifiedTime ?? new Date().toISOString(),
    fileName: saved.name || BACKUP_FILE_NAME,
  };
}

export async function downloadCreatorSpaceBackupFromDrive(
  token: string,
): Promise<{ backup: unknown; modifiedTime: string }> {
  const folderId = await getOrCreateBackupFolder(token);
  const file = await findBackupFile(token, folderId);
  if (!file)
    throw new Error(
      "No FriendCheck backup file was found in your Google Drive folder.",
    );

  const response = await fetch(
    `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(file.id)}?alt=media`,
    { headers: { Authorization: `Bearer ${token}` } },
  );
  if (!response.ok) {
    throw new Error(
      `Could not download the FriendCheck backup (${response.status}).`,
    );
  }
  const backup: unknown = await response.json();
  return {
    backup,
    modifiedTime: file.modifiedTime ?? new Date().toISOString(),
  };
}
