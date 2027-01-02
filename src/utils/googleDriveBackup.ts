const DRIVE_SCOPE = "https://www.googleapis.com/auth/drive.file";
const BACKUP_FOLDER_NAME = "FriendCheck Backups";
const BACKUP_FILE_NAME = "FriendCheck-backup.fcb";
interface GoogleCodeResponse {
  code?: string;
  error?: string;
  error_description?: string;
}
interface GoogleAccessTokenResponse {
  access_token?: string;
  expires_in?: number;
  error?: string;
}

interface GoogleDriveFile {
  id: string;
  name: string;
  modifiedTime?: string;
  size?: string;
  version?: string;
  appProperties?: Record<string, string>;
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

/** User-gesture-only code flow; the resulting access token remains in memory. */
export function requestGoogleDriveAccessToken(): Promise<string> {
  const clientId = getGoogleClientId();
  const oauth = window.google?.accounts?.oauth2;
  if (!oauth)
    throw new Error(
      "Google Identity Services did not load. Check your connection and retry.",
    );
  return new Promise((resolve, reject) => {
    const client = oauth.initCodeClient({
      client_id: clientId,
      scope: DRIVE_SCOPE,
      ux_mode: "popup",
      redirect_uri: window.location.origin,
      callback: (response: GoogleCodeResponse) => {
        if (response.error || !response.code) {
          reject(
            new Error(
              response.error_description ||
                response.error ||
                "Google authorization was not completed.",
            ),
          );
          return;
        }
        void (async () => {
          try {
            const exchange = await fetch("/api/google/oauth-code", {
              method: "POST",
              headers: {
                "Content-Type":
                  "application/x-www-form-urlencoded;charset=UTF-8",
                "X-Requested-With": "XmlHttpRequest",
              },
              body: new URLSearchParams({ code: response.code! }),
            });
            const payload = (await exchange
              .json()
              .catch(() => ({}))) as GoogleAccessTokenResponse;
            if (!exchange.ok || !payload.access_token) {
              throw new Error(
                payload.error ||
                  "FriendCheck could not complete Google authorization. Please retry.",
              );
            }
            resolve(payload.access_token);
          } catch (error) {
            reject(
              error instanceof Error
                ? error
                : new Error("Google authorization failed. Please retry."),
            );
          }
        })();
      },
      error_callback: (error: { type?: string; message?: string }) => {
        reject(
          new Error(
            error.message || error.type || "Google authorization failed.",
          ),
        );
      },
    });
    client.requestCode();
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
    `https://www.googleapis.com/drive/v3/files?q=${encodeURIComponent(query)}&pageSize=1&orderBy=modifiedTime desc&fields=files(id,name,modifiedTime,size,version,appProperties)`,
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
    ? `https://www.googleapis.com/upload/drive/v3/files/${encodeURIComponent(fileId)}?uploadType=resumable&fields=id,name,modifiedTime,size,version,appProperties`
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

async function sha256Hex(value: string): Promise<string> {
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(value),
  );
  return Array.from(new Uint8Array(digest), (byte) =>
    byte.toString(16).padStart(2, "0"),
  ).join("");
}

export async function getCreatorSpaceBackupFileVersion(
  token: string,
): Promise<string | null> {
  const folderId = await getOrCreateBackupFolder(token);
  const file = await findBackupFile(token, folderId);
  if (!file) return null;
  if (!file.version) {
    throw new Error(
      "Google Drive did not return a backup file version. Safe synchronization cannot continue.",
    );
  }
  return file.version;
}

export function assertDriveBackupVersion(
  existing: { version?: string } | null,
  expectedVersion?: string | null,
): void {
  if (expectedVersion !== undefined) {
    const matches =
      expectedVersion === null
        ? existing === null
        : existing?.version === expectedVersion;
    if (!matches)
      throw new Error(
        "The Google Drive backup changed on another device. Download it again and reconcile before uploading.",
      );
  } else if (existing) {
    throw new Error(
      "A Google Drive backup already exists. Use Sync with Drive instead of replacing it with a device-local snapshot.",
    );
  }
}

export async function uploadCreatorSpaceBackupToDrive(
  token: string,
  encryptedBackup: unknown,
  options: {
    expectedVersion?: string | null;
    snapshotFingerprint?: string;
  } = {},
): Promise<{ modifiedTime: string; fileName: string; fileVersion: string }> {
  const folderId = await getOrCreateBackupFolder(token);
  const existing = await findBackupFile(token, folderId);
  assertDriveBackupVersion(existing, options.expectedVersion);
  if (existing && !existing.version) {
    throw new Error(
      "Google Drive did not return a file version. The backup was not overwritten.",
    );
  }

  const serialized = JSON.stringify(encryptedBackup);
  const ciphertextFingerprint = await sha256Hex(serialized);
  const appProperties: Record<string, string> = {
    friendcheckFormatVersion: "3",
    friendcheckCiphertextFingerprint: ciphertextFingerprint,
    ...(options.snapshotFingerprint
      ? { friendcheckSnapshotFingerprint: options.snapshotFingerprint }
      : {}),
    ...(existing?.version ? { friendcheckBaseVersion: existing.version } : {}),
  };
  const content = new Blob([serialized], { type: "application/json" });
  const metadata = existing
    ? { name: BACKUP_FILE_NAME, appProperties }
    : {
        name: BACKUP_FILE_NAME,
        mimeType: "application/json",
        parents: [folderId],
        appProperties,
      };

  // Use one metadata+media upload so the private fingerprint metadata and
  // encrypted content are committed as the same Drive file revision.
  const saved = await uploadResumable(
    token,
    existing?.id ?? null,
    metadata,
    content,
  );
  if (!saved.id) {
    throw new Error("Google Drive did not identify the uploaded backup file.");
  }

  const verified = await driveRequest<GoogleDriveFile>(
    token,
    `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(saved.id)}?fields=id,name,modifiedTime,size,version,appProperties`,
  );
  if (
    !verified.version ||
    verified.appProperties?.friendcheckCiphertextFingerprint !==
      ciphertextFingerprint
  ) {
    throw new Error(
      "Google Drive read-back verification did not match the uploaded backup. The backup was not acknowledged as synchronized.",
    );
  }
  if (
    existing?.version &&
    Number(verified.version) <= Number(existing.version)
  ) {
    throw new Error(
      "Google Drive did not advance the backup file version. The backup was not acknowledged as synchronized.",
    );
  }
  const mediaResponse = await fetch(
    `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(saved.id)}?alt=media`,
    { headers: { Authorization: `Bearer ${token}` } },
  );
  if (!mediaResponse.ok)
    throw new Error(
      `Google Drive metadata was saved, but the uploaded backup could not be read back (${mediaResponse.status}). Retry synchronization.`,
    );
  const storedCiphertext = await mediaResponse.text();
  if ((await sha256Hex(storedCiphertext)) !== ciphertextFingerprint) {
    throw new Error(
      "Google Drive stored content did not match the uploaded encrypted backup. The backup was not acknowledged as synchronized.",
    );
  }

  return {
    modifiedTime: verified.modifiedTime ?? new Date().toISOString(),
    fileName: verified.name || BACKUP_FILE_NAME,
    fileVersion: verified.version,
  };
}

export async function downloadCreatorSpaceBackupFromDrive(
  token: string,
): Promise<{
  backup: unknown;
  modifiedTime: string;
  fileVersion: string;
  appProperties: Record<string, string>;
}> {
  const folderId = await getOrCreateBackupFolder(token);
  const file = await findBackupFile(token, folderId);
  if (!file)
    throw new Error(
      "No FriendCheck backup file was found in your Google Drive folder.",
    );
  if (!file.version) {
    throw new Error(
      "Google Drive did not return a backup file version. Safe synchronization cannot continue.",
    );
  }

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
    fileVersion: file.version ?? "",
    appProperties: file.appProperties ?? {},
  };
}
