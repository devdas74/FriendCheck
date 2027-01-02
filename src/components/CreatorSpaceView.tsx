import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Check,
  Cloud,
  Copy,
  KeyRound,
  Laptop,
  Link2,
  Plus,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Smartphone,
  Trash2,
} from "lucide-react";
import type {
  CreatorDevice,
  CreatorSpaceSummary,
  LocalImportSummary,
  PairingInspectResult,
  PairingStartResult,
  Quiz,
} from "../types";
import { EN_COPY } from "../i18n/en";
import { personalHistorySyncSchema } from "../shared/validation";
import {
  decryptCreatorSpaceBackup,
  encryptCreatorSpaceBackup,
  generateBackupRecoveryCode,
} from "../shared/creatorSpaceBackup";
import {
  validateCreatorSpaceBackupSnapshot,
  type CreatorSpaceBackupSnapshot,
} from "../shared/creatorSpaceBackupSnapshot";
import {
  ApiError,
  apiClaimLegacyQuiz,
  apiCompleteDevicePairing,
  apiCreateCreatorSpace,
  apiDecideDevicePairing,
  apiImportLocalData,
  apiGetCreatorSpace,
  apiInspectDevicePairing,
  apiListSpaceDevices,
  apiListSpaceQuizzes,
  apiPollDevicePairingStatus,
  apiRecoverCreatorSpace,
  apiRenameSpaceDevice,
  apiRevokeAllSpaceDevices,
  apiRevokeOtherSpaceDevices,
  apiRevokeSpaceDevice,
  apiRotateSpaceRecoveryKey,
  apiStartDevicePairing,
  apiSyncPersonalAttempts,
  apiUpdateSpacePreferences,
} from "../utils/api";
import {
  buildShareUrl,
  extractQuizSlug,
  formatRelativeDate,
} from "../utils/share";
import {
  loadActiveBackupRestore,
  loadAttempts,
  loadCustomQuizzes,
  loadLastBackupAt,
  loadSavedPlayerName,
  saveLastBackupAt,
} from "../utils/storage";
import {
  abortActiveCreatorSpaceBackupRestore,
  createCreatorSpaceBackupSnapshot,
  restoreCreatorSpaceBackupSnapshot,
} from "../utils/creatorSpaceBackupSnapshot";
import {
  downloadCreatorSpaceBackupFromDrive,
  requestGoogleDriveAccessToken,
  uploadCreatorSpaceBackupToDrive,
} from "../utils/googleDriveBackup";
import {
  apiAcquireCreatorSpaceSyncLease,
  apiGetCreatorSpaceSyncState,
  apiReleaseCreatorSpaceSyncLease,
} from "../utils/creatorSpaceSyncApi";
import { synchronizeCreatorSpaceWithDrive } from "../utils/creatorSpaceSyncCoordinator";
import { QrCodeSvg } from "./QrCodeSvg";
import { QrScanner } from "./QrScanner";
import { TurnstileWidget, isTurnstileConfigured } from "./TurnstileWidget";

interface CreatorSpaceViewProps {
  space: CreatorSpaceSummary | null;
  isLoading: boolean;
  onSpaceChanged: (next: CreatorSpaceSummary | null) => void;
  onRefreshQuizzes: () => Promise<void>;
  onManageQuiz: (quiz: Quiz) => void;
  onPlayQuiz: (quiz: Quiz) => void;
  onCopyLink: (quiz: Quiz) => void;
  onCreateQuiz: () => void;
  onToast: (message: string) => void;
  googleDriveAvailable: boolean;
  googleDriveUnavailableReason: string;
}

type UnauthTab = "create" | "link" | "recover";
type AuthTab = "quizzes" | "devices" | "pair" | "claim" | "import" | "settings";

function formatCountdown(msRemaining: number): string {
  const totalSec = Math.max(0, Math.ceil(msRemaining / 1000));
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  return `${mins}:${String(secs).padStart(2, "0")}`;
}

function isMobileSummary(summary: string): boolean {
  const s = summary.toLowerCase();
  return s.includes("android") || s.includes("iphone") || s.includes("ipad");
}

export function CreatorSpaceView({
  space,
  isLoading,
  onSpaceChanged,
  onRefreshQuizzes,
  onManageQuiz,
  onPlayQuiz,
  onCopyLink,
  onCreateQuiz,
  onToast,
  googleDriveAvailable,
  googleDriveUnavailableReason,
}: CreatorSpaceViewProps) {
  const turnstileEnabled = isTurnstileConfigured();

  // One-time recovery key modal/panel state (creation or rotation)
  const [oneTimeKey, setOneTimeKey] = useState<{
    key: string;
    context: "created" | "rotated";
    pendingSpace?: CreatorSpaceSummary;
  } | null>(null);
  const [oneTimeSaved, setOneTimeSaved] = useState(false);
  const [copiedKey, setCopiedKey] = useState(false);
  const [postRecoveryBanner, setPostRecoveryBanner] = useState(false);

  // Unauthenticated state
  const [unauthTab, setUnauthTab] = useState<UnauthTab>("create");
  const [newDeviceLabel, setNewDeviceLabel] = useState("");
  const [newCreatorName, setNewCreatorName] = useState(() =>
    loadSavedPlayerName(),
  );
  const [createTurnstile, setCreateTurnstile] = useState("");
  const [createTurnstileReset, setCreateTurnstileReset] = useState(0);
  const [isCreating, setIsCreating] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);

  // Unauth pairing requester state
  const [pairLabel, setPairLabel] = useState("");
  const [activePairing, setActivePairing] = useState<PairingStartResult | null>(
    null,
  );
  const [pairingStatus, setPairingStatus] = useState<string>("idle");
  const [pairingError, setPairingError] = useState<string | null>(null);
  const [pairingNow, setPairingNow] = useState(() => Date.now());
  const [copiedPayload, setCopiedPayload] = useState(false);
  const pollTimerRef = useRef<number | null>(null);

  // Unauth recovery state
  const [recoverKeyInput, setRecoverKeyInput] = useState("");
  const [recoverDeviceLabel, setRecoverDeviceLabel] = useState("");
  const [recoverTurnstile, setRecoverTurnstile] = useState("");
  const [recoverTurnstileReset, setRecoverTurnstileReset] = useState(0);
  const [isRecovering, setIsRecovering] = useState(false);
  const [recoverError, setRecoverError] = useState<string | null>(null);

  // Authenticated state
  const [authTab, setAuthTab] = useState<AuthTab>("quizzes");
  const [spaceQuizzes, setSpaceQuizzes] = useState<Quiz[]>([]);
  const [devices, setDevices] = useState<CreatorDevice[]>([]);
  const [isLoadingDetails, setIsLoadingDetails] = useState(false);
  const [detailsError, setDetailsError] = useState<string | null>(null);

  // Device rename & revocation
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState("");
  const [confirmRevokeAll, setConfirmRevokeAll] = useState(false);
  const [busyDeviceId, setBusyDeviceId] = useState<string | null>(null);

  // Authorized device pairing approval state
  const [approveInput, setApproveInput] = useState("");
  const [isQrScannerOpen, setIsQrScannerOpen] = useState(false);
  const [inspectedPairing, setInspectedPairing] =
    useState<PairingInspectResult | null>(null);
  const [approveError, setApproveError] = useState<string | null>(null);
  const [approveMessage, setApproveMessage] = useState<string | null>(null);
  const [isInspecting, setIsInspecting] = useState(false);
  const [isDeciding, setIsDeciding] = useState(false);

  // Legacy claim state
  const [claimSlugInput, setClaimSlugInput] = useState("");
  const [claimRecoveryCode, setClaimRecoveryCode] = useState("");
  const [claimConfirmed, setClaimConfirmed] = useState(false);
  const [isClaiming, setIsClaiming] = useState(false);
  const [claimError, setClaimError] = useState<string | null>(null);
  const [claimResult, setClaimResult] = useState<string | null>(null);

  // Local import state
  const [importPrefSelected, setImportPrefSelected] = useState(true);
  const [importAttemptsSelected, setImportAttemptsSelected] = useState(false);
  const [isImportingAttempts, setIsImportingAttempts] = useState(false);
  const [personalHistoryImportResult, setPersonalHistoryImportResult] =
    useState<{ inserted: number; skipped: number; invalid: number } | null>(
      null,
    );
  const [isImporting, setIsImporting] = useState(false);
  const [importError, setImportError] = useState<string | null>(null);
  const [importResult, setImportResult] = useState<LocalImportSummary | null>(
    null,
  );

  // Settings / preferences state
  const [prefName, setPrefName] = useState("");
  const [prefLocale, setPrefLocale] = useState<"en" | "hi">("en");
  const [prefPublic, setPrefPublic] = useState(false);
  const [prefSyncPersonalHistory, setPrefSyncPersonalHistory] = useState(false);
  const [prefBusy, setPrefBusy] = useState(false);
  const [prefError, setPrefError] = useState<string | null>(null);
  const [prefConflictState, setPrefConflictState] =
    useState<CreatorSpaceSummary | null>(null);
  const [confirmRotateKey, setConfirmRotateKey] = useState(false);
  const [isRotatingKey, setIsRotatingKey] = useState(false);

  // Optional encrypted Google Drive backup.
  const [backupBusy, setBackupBusy] = useState(false);
  const [backupError, setBackupError] = useState<string | null>(null);
  const [lastBackupAt, setLastBackupAt] = useState<string | null>(() =>
    loadLastBackupAt(),
  );
  const [syncCheck, setSyncCheck] = useState<{
    revision: number;
    checkedAt: string;
    error: string | null;
  } | null>(null);
  const [syncCheckBusy, setSyncCheckBusy] = useState(false);
  const [backupRecoveryCode, setBackupRecoveryCode] = useState<string | null>(
    null,
  );
  const [backupRecoveryCodeSaved, setBackupRecoveryCodeSaved] = useState(false);
  const [pendingBackupUpload, setPendingBackupUpload] = useState<{
    encrypted: Awaited<ReturnType<typeof encryptCreatorSpaceBackup>>;
    snapshotFingerprint?: string;
  } | null>(null);
  const [restoreCode, setRestoreCode] = useState("");
  const [pendingRestoreSnapshot, setPendingRestoreSnapshot] =
    useState<CreatorSpaceBackupSnapshot | null>(null);
  const [restorePreferencesConflict, setRestorePreferencesConflict] =
    useState(false);
  const [restoreProgress, setRestoreProgress] = useState<string | null>(null);
  const [restoreLinks, setRestoreLinks] = useState<Array<{
    title: string;
    url: string;
  }> | null>(null);
  const [hasActiveRestore, setHasActiveRestore] = useState(() =>
    Boolean(loadActiveBackupRestore()),
  );
  const googleDriveConfigured = Boolean(import.meta.env.VITE_GOOGLE_CLIENT_ID);

  const localSnapshot = useMemo(() => {
    const savedName = loadSavedPlayerName();
    const localQuizzes = loadCustomQuizzes();
    const localAttempts = loadAttempts();
    return { savedName, localQuizzes, localAttempts };
  }, [authTab]);

  useEffect(() => {
    if (!space) return;
    setPrefName(space.preferences.defaultCreatorName ?? "");
    setPrefLocale(space.preferences.locale);
    setPrefPublic(space.preferences.defaultIsPublic);
    setPrefSyncPersonalHistory(space.preferences.syncPersonalHistory);
  }, [space]);

  const loadSpaceDetails = useCallback(async () => {
    if (!space) return;
    setIsLoadingDetails(true);
    setDetailsError(null);
    try {
      const [quizList, deviceList] = await Promise.all([
        apiListSpaceQuizzes(),
        apiListSpaceDevices(),
      ]);
      setSpaceQuizzes(quizList);
      setDevices(deviceList);
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) {
        onSpaceChanged(null);
        return;
      }
      setDetailsError(
        err instanceof Error
          ? err.message
          : "Could not load Creator Space details.",
      );
    } finally {
      setIsLoadingDetails(false);
    }
  }, [space, onSpaceChanged]);

  useEffect(() => {
    if (space && !oneTimeKey) {
      void loadSpaceDetails();
    }
  }, [space, oneTimeKey, loadSpaceDetails]);

  useEffect(() => {
    if (!space || oneTimeKey || !googleDriveAvailable) return;
    let cancelled = false;
    setSyncCheckBusy(true);
    void apiGetCreatorSpaceSyncState({ pageSize: 1 })
      .then((state) => {
        if (cancelled) return;
        setSyncCheck({
          revision: state.space.revision,
          checkedAt: new Date().toISOString(),
          error: null,
        });
      })
      .catch((error: unknown) => {
        if (cancelled) return;
        setSyncCheck({
          revision: space?.revision ?? 0,
          checkedAt: new Date().toISOString(),
          error:
            error instanceof Error
              ? error.message
              : "Could not check production sync state.",
        });
      })
      .finally(() => {
        if (!cancelled) setSyncCheckBusy(false);
      });
    return () => {
      cancelled = true;
    };
  }, [space?.id, space?.revision, oneTimeKey, googleDriveAvailable]);

  // Countdown tick while pairing is active
  useEffect(() => {
    if (!activePairing) return;
    const timer = window.setInterval(() => setPairingNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [activePairing]);

  // Bounded polling loop for waiting pairing challenge
  useEffect(() => {
    if (!activePairing || pairingStatus !== "pending") return;
    let cancelled = false;
    let delayMs = 2000;

    const poll = async () => {
      if (cancelled) return;
      if (Date.now() >= Date.parse(activePairing.expiresAt)) {
        setPairingStatus("expired");
        return;
      }
      try {
        const res = await apiPollDevicePairingStatus(
          activePairing.pairingSecret,
        );
        if (cancelled) return;
        setPairingStatus(res.status);
        if (res.status === "approved") {
          const completed = await apiCompleteDevicePairing(
            activePairing.pairingSecret,
          );
          if (cancelled) return;
          setActivePairing(null);
          onSpaceChanged(completed.space);
          await onRefreshQuizzes();
          onToast("This device is now linked to your Creator Space.");
          return;
        }
        if (res.status === "pending") {
          delayMs = Math.min(5000, Math.round(delayMs * 1.2));
          pollTimerRef.current = window.setTimeout(() => void poll(), delayMs);
        }
      } catch (err) {
        if (cancelled) return;
        setPairingError(
          err instanceof Error
            ? err.message
            : "Could not check pairing status.",
        );
        delayMs = Math.min(6000, delayMs + 1000);
        pollTimerRef.current = window.setTimeout(() => void poll(), delayMs);
      }
    };

    pollTimerRef.current = window.setTimeout(() => void poll(), delayMs);
    return () => {
      cancelled = true;
      if (pollTimerRef.current) {
        window.clearTimeout(pollTimerRef.current);
      }
    };
  }, [activePairing, pairingStatus, onSpaceChanged, onRefreshQuizzes, onToast]);

  const copyText = (text: string, onDone: () => void) => {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard
        .writeText(text)
        .then(onDone)
        .catch(() => {});
    }
  };

  const handleCreateSpace = async (e: React.FormEvent) => {
    e.preventDefault();
    if (turnstileEnabled && !createTurnstile) {
      setCreateError("Complete the verification check before continuing.");
      return;
    }
    setIsCreating(true);
    setCreateError(null);
    try {
      const result = await apiCreateCreatorSpace({
        ...(newDeviceLabel.trim()
          ? { deviceLabel: newDeviceLabel.trim() }
          : {}),
        ...(newCreatorName.trim()
          ? { defaultCreatorName: newCreatorName.trim() }
          : {}),
        ...(createTurnstile ? { turnstileToken: createTurnstile } : {}),
      });
      setOneTimeSaved(false);
      setOneTimeKey({
        key: result.recoveryKey,
        context: "created",
        pendingSpace: result.space,
      });
      setCreateTurnstile("");
      await onRefreshQuizzes();
    } catch (err) {
      setCreateError(
        err instanceof Error ? err.message : "Could not create Creator Space.",
      );
      if (turnstileEnabled) setCreateTurnstileReset((p) => p + 1);
    } finally {
      setIsCreating(false);
    }
  };

  const handleStartPairing = async () => {
    setPairingError(null);
    setPairingStatus("starting");
    try {
      const started = await apiStartDevicePairing(
        pairLabel.trim() || undefined,
      );
      setActivePairing(started);
      setPairingStatus("pending");
      setPairingNow(Date.now());
    } catch (err) {
      setPairingStatus("idle");
      setPairingError(
        err instanceof Error ? err.message : "Could not start pairing.",
      );
    }
  };

  const handleRecoverSpace = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!recoverKeyInput.trim()) {
      setRecoverError("Enter your Creator Space recovery key.");
      return;
    }
    if (turnstileEnabled && !recoverTurnstile) {
      setRecoverError("Complete the verification check before continuing.");
      return;
    }
    setIsRecovering(true);
    setRecoverError(null);
    try {
      const res = await apiRecoverCreatorSpace({
        recoveryKey: recoverKeyInput.trim(),
        ...(recoverDeviceLabel.trim()
          ? { deviceLabel: recoverDeviceLabel.trim() }
          : {}),
        ...(recoverTurnstile ? { turnstileToken: recoverTurnstile } : {}),
      });
      setRecoverKeyInput("");
      setPostRecoveryBanner(true);
      setAuthTab("devices");
      onSpaceChanged(res.space);
      await onRefreshQuizzes();
      onToast("Creator Space recovered on this device.");
    } catch (err) {
      setRecoverError(
        err instanceof Error ? err.message : "Invalid recovery key.",
      );
      if (turnstileEnabled) setRecoverTurnstileReset((p) => p + 1);
    } finally {
      setIsRecovering(false);
    }
  };

  const handleQrScan = useCallback((value: string) => {
    setApproveInput(value);
    setIsQrScannerOpen(false);
    setInspectedPairing(null);
    setApproveError(null);
    setApproveMessage(
      "QR captured. Review the device details before approving.",
    );
  }, []);

  const handleInspectPairing = async (e: React.FormEvent) => {
    e.preventDefault();
    const raw = approveInput.trim();
    if (!raw) {
      setApproveError(
        "Paste the pairing QR text or enter the 6-character code.",
      );
      return;
    }
    setIsInspecting(true);
    setApproveError(null);
    setApproveMessage(null);
    setInspectedPairing(null);
    try {
      const isQr = raw.startsWith("fc-pair-v1:");
      const inspected = await apiInspectDevicePairing(
        isQr ? { qrPayload: raw } : { confirmationCode: raw },
      );
      setInspectedPairing(inspected);
    } catch (err) {
      setApproveError(
        err instanceof Error
          ? err.message
          : "Could not find a matching pairing request.",
      );
    } finally {
      setIsInspecting(false);
    }
  };

  const handleDecidePairing = async (decision: "approve" | "reject") => {
    if (!inspectedPairing) return;
    setIsDeciding(true);
    setApproveError(null);
    try {
      await apiDecideDevicePairing({
        pairingId: inspectedPairing.pairingId,
        confirmationCode: inspectedPairing.confirmationCode,
        decision,
      });
      setApproveMessage(
        decision === "approve"
          ? `Approved ${inspectedPairing.requesterLabel}. That device will finish linking automatically.`
          : `Rejected pairing request from ${inspectedPairing.requesterLabel}.`,
      );
      setInspectedPairing(null);
      setApproveInput("");
      // Approval and pairing completion are symmetric: both devices refresh
      // their Space-owned quiz inventory from the shared D1 source.
      await Promise.all([loadSpaceDetails(), onRefreshQuizzes()]);
    } catch (err) {
      setApproveError(
        err instanceof Error ? err.message : "Could not complete decision.",
      );
    } finally {
      setIsDeciding(false);
    }
  };

  const handleRenameDevice = async (deviceId: string) => {
    const label = renameDraft.trim();
    if (!label) return;
    setBusyDeviceId(deviceId);
    try {
      await apiRenameSpaceDevice(deviceId, label);
      setRenamingId(null);
      setRenameDraft("");
      await loadSpaceDetails();
      onToast("Device renamed.");
    } catch (err) {
      onToast(err instanceof Error ? err.message : "Could not rename device.");
    } finally {
      setBusyDeviceId(null);
    }
  };

  const handleRevokeDevice = async (device: CreatorDevice) => {
    setBusyDeviceId(device.id);
    try {
      const res = await apiRevokeSpaceDevice(device.id);
      if (res.revokedSelf) {
        onSpaceChanged(null);
        await onRefreshQuizzes();
        onToast("This device has been signed out of your Creator Space.");
        return;
      }
      await loadSpaceDetails();
      onToast(`Revoked ${device.label}.`);
    } catch (err) {
      onToast(err instanceof Error ? err.message : "Could not revoke device.");
    } finally {
      setBusyDeviceId(null);
    }
  };

  const handleRevokeOthers = async () => {
    setBusyDeviceId("others");
    try {
      const res = await apiRevokeOtherSpaceDevices();
      await loadSpaceDetails();
      onToast(
        res.revokedCount > 0
          ? `Revoked ${res.revokedCount} other device${res.revokedCount === 1 ? "" : "s"}.`
          : "No other active devices to revoke.",
      );
    } catch (err) {
      onToast(
        err instanceof Error ? err.message : "Could not revoke other devices.",
      );
    } finally {
      setBusyDeviceId(null);
    }
  };

  const handleRevokeAll = async () => {
    setBusyDeviceId("all");
    try {
      await apiRevokeAllSpaceDevices();
      setConfirmRevokeAll(false);
      onSpaceChanged(null);
      await onRefreshQuizzes();
      onToast("All linked devices have been revoked.");
    } catch (err) {
      onToast(
        err instanceof Error ? err.message : "Could not revoke all devices.",
      );
    } finally {
      setBusyDeviceId(null);
    }
  };

  const handleClaimQuiz = async (e: React.FormEvent) => {
    e.preventDefault();
    const slug = extractQuizSlug(claimSlugInput);
    if (!slug) {
      setClaimError("Enter a valid FriendCheck quiz link or slug.");
      return;
    }
    if (!claimConfirmed) {
      setClaimError("Confirm that you want to add this quiz to your Space.");
      return;
    }
    setIsClaiming(true);
    setClaimError(null);
    setClaimResult(null);
    try {
      const res = await apiClaimLegacyQuiz({
        slug,
        ...(claimRecoveryCode.trim()
          ? { recoveryCode: claimRecoveryCode.trim() }
          : {}),
        confirm: true,
      });
      setClaimResult(
        res.status === "already_claimed"
          ? `"${res.title}" is already linked to your Creator Space.`
          : `Added "${res.title}" to your Creator Space. Its original recovery code still works.`,
      );
      setClaimSlugInput("");
      setClaimRecoveryCode("");
      setClaimConfirmed(false);
      await Promise.all([loadSpaceDetails(), onRefreshQuizzes()]);
    } catch (err) {
      setClaimError(
        err instanceof Error ? err.message : "Could not claim quiz.",
      );
    } finally {
      setIsClaiming(false);
    }
  };

  const handleImportLocal = async () => {
    if (!importPrefSelected || !localSnapshot.savedName) return;
    setIsImporting(true);
    setImportError(null);
    setImportResult(null);
    try {
      const summary = await apiImportLocalData({
        sourceKey: "friendcheck_player_name_v1",
        items: [
          {
            dedupKey: `player-name:${localSnapshot.savedName.toLowerCase()}`,
            recordType: "creator_preference",
            payload: { defaultCreatorName: localSnapshot.savedName },
          },
        ],
      });
      setImportResult(summary);
      await loadSpaceDetails();
      onToast(
        `Import complete: ${summary.imported} imported, ${summary.skipped} skipped, ${summary.rejected} rejected.`,
      );
    } catch (err) {
      setImportError(
        err instanceof Error ? err.message : "Could not import local data.",
      );
    } finally {
      setIsImporting(false);
    }
  };

  const handleImportPersonalHistory = async () => {
    if (
      !space?.preferences.syncPersonalHistory ||
      !importAttemptsSelected ||
      localSnapshot.localAttempts.length === 0
    ) {
      return;
    }
    setIsImportingAttempts(true);
    setPersonalHistoryImportResult(null);
    setImportError(null);
    try {
      let inserted = 0;
      let skipped = 0;
      const attempts = localSnapshot.localAttempts.filter(
        (attempt) =>
          personalHistorySyncSchema.safeParse({ attempts: [attempt] }).success,
      );
      const invalid = localSnapshot.localAttempts.length - attempts.length;
      for (let index = 0; index < attempts.length; index += 25) {
        const result = await apiSyncPersonalAttempts(
          attempts.slice(index, index + 25),
        );
        inserted += result.inserted;
        skipped += result.skipped;
      }
      setPersonalHistoryImportResult({ inserted, skipped, invalid });
      setImportAttemptsSelected(false);
      onToast(
        `Personal history imported: ${inserted} added, ${skipped} already present.`,
      );
    } catch (err) {
      setImportError(
        err instanceof Error
          ? err.message
          : "Could not import personal attempt history. You can safely retry.",
      );
    } finally {
      setIsImportingAttempts(false);
    }
  };

  const handleSavePreferences = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!space) return;
    setPrefBusy(true);
    setPrefError(null);
    setPrefConflictState(null);
    try {
      const updated = await apiUpdateSpacePreferences({
        expectedRevision: space.revision,
        defaultCreatorName: prefName.trim() || null,
        locale: prefLocale,
        defaultIsPublic: prefPublic,
        syncPersonalHistory: prefSyncPersonalHistory,
      });
      onSpaceChanged(updated);
      onToast("Creator Space preferences saved.");
    } catch (err) {
      if (
        err instanceof ApiError &&
        err.status === 409 &&
        err.code === "REVISION_CONFLICT" &&
        err.data?.["serverState"]
      ) {
        setPrefConflictState(err.data["serverState"] as CreatorSpaceSummary);
      }
      setPrefError(
        err instanceof Error ? err.message : "Could not save preferences.",
      );
    } finally {
      setPrefBusy(false);
    }
  };

  const handleBackupNow = async () => {
    if (!space || pendingBackupUpload || backupRecoveryCode) return;
    setBackupBusy(true);
    setBackupError(null);
    setRestoreProgress("Preparing encrypted backup...");
    try {
      const snapshot = await createCreatorSpaceBackupSnapshot();
      const recoveryCode = generateBackupRecoveryCode();
      const encrypted = await encryptCreatorSpaceBackup(snapshot, recoveryCode);
      setPendingBackupUpload({
        encrypted,
        snapshotFingerprint: snapshot.syncMetadata.snapshotFingerprint,
      });
      setBackupRecoveryCode(recoveryCode);
      setBackupRecoveryCodeSaved(false);
      setRestoreProgress(null);
      setBackupError(null);
    } catch (error) {
      setBackupError(
        error instanceof Error
          ? error.message
          : "Could not prepare the Google Drive backup.",
      );
      setRestoreProgress(null);
    } finally {
      setBackupBusy(false);
    }
  };

  const handleSaveAndUploadBackup = async () => {
    if (!pendingBackupUpload || !backupRecoveryCode) return;
    setBackupRecoveryCodeSaved(true);
    setBackupBusy(true);
    setBackupError(null);
    setRestoreProgress("Connecting to Google Drive...");
    const leaseId = crypto.randomUUID();
    let leaseAcquired = false;
    try {
      const token = await requestGoogleDriveAccessToken();
      await apiAcquireCreatorSpaceSyncLease(leaseId);
      leaseAcquired = true;
      setRestoreProgress("Uploading encrypted backup...");
      const saved = await uploadCreatorSpaceBackupToDrive(
        token,
        pendingBackupUpload.encrypted,
        {
          expectedVersion: null,
          snapshotFingerprint: pendingBackupUpload.snapshotFingerprint,
        },
      );
      setLastBackupAt(saved.modifiedTime);
      saveLastBackupAt(saved.modifiedTime);
      setPendingBackupUpload(null);
      setBackupRecoveryCode(null);
      setBackupRecoveryCodeSaved(false);
      setRestoreProgress(null);
      onToast("Encrypted FriendCheck backup saved to Google Drive.");
    } catch (error) {
      setBackupError(
        error instanceof Error
          ? error.message
          : "Could not upload the Google Drive backup. Your existing Drive backup was not intentionally replaced unless the upload completed.",
      );
      setRestoreProgress(null);
    } finally {
      if (leaseAcquired) {
        await apiReleaseCreatorSpaceSyncLease(leaseId).catch(() => undefined);
      }
      setBackupBusy(false);
    }
  };

  const handleDiscardPendingBackup = () => {
    setPendingBackupUpload(null);
    setBackupRecoveryCode(null);
    setBackupRecoveryCodeSaved(false);
    setBackupError(null);
    setRestoreProgress(null);
  };

  const runRestoreSnapshot = async (
    snapshot: CreatorSpaceBackupSnapshot,
    skipPreferences = false,
  ) => {
    setBackupBusy(true);
    setBackupError(null);
    try {
      const result = await restoreCreatorSpaceBackupSnapshot(snapshot, {
        skipPreferences,
        onProgress: (progress) => {
          setRestoreProgress(
            `${progress.phase}: ${progress.completed}/${progress.total}`,
          );
        },
        confirmAfterPreflight: skipPreferences
          ? undefined
          : (preview) => {
              const destination =
                preview.mode === "same_space"
                  ? "the original Creator Space"
                  : "this Creator Space with new quiz links";
              return window.confirm(
                `Preflight completed: no conflicting quiz IDs, share links, or record IDs were found.\n\nRestore into ${destination}?\n\n${preview.quizCount} quizzes, ${preview.participantCount} official participant results, and ${preview.personalAttemptCount} personal history records. Official submissions receive new participant identities; previous browser-level duplicate-prevention associations cannot be restored. Existing records will not be overwritten.`,
              );
            },
      });
      if (result.cancelled) {
        setPendingRestoreSnapshot(null);
        setHasActiveRestore(false);
        setRestoreProgress(null);
        setRestoreCode("");
        onToast(
          "Restore cancelled after preflight. No backup records were restored.",
        );
        return;
      }
      const refreshed = await apiGetCreatorSpace();
      if (refreshed.space) onSpaceChanged(refreshed.space);
      await onRefreshQuizzes();

      if (result.mode === "clone") {
        const links = result.restoredQuizzes.map((restored) => {
          const source = snapshot.creatorSpaceData.quizzes.find(
            (item) => item.quiz.id === restored.sourceQuizId,
          );
          const quiz = source?.quiz;
          const shareUrl = quiz
            ? buildShareUrl({
                ...quiz,
                slug: restored.slug,
                isStarter: false,
                source: "backend",
              })
            : `${window.location.origin}/?quiz=${encodeURIComponent(restored.slug)}`;
          return {
            title: quiz?.title ?? "Restored quiz",
            url: shareUrl,
          };
        });
        setRestoreLinks(links);
      } else {
        setRestoreLinks(null);
      }

      setPendingRestoreSnapshot(null);
      setRestorePreferencesConflict(false);
      setRestoreCode("");
      setHasActiveRestore(false);
      setRestoreProgress(null);
      onToast(
        result.preferencesRestored
          ? "FriendCheck backup restored."
          : "Backup restored. Your current Creator Space preferences were kept.",
      );
      if (result.preservedPlayerName) {
        onToast("Your existing local player name was kept.");
      }
    } catch (error) {
      const message =
        error instanceof Error
          ? error.message
          : "Could not restore the backup.";
      setBackupError(message);
      setRestorePreferencesConflict(
        message.includes(
          "Creator Space preferences changed during restoration",
        ),
      );
      setHasActiveRestore(
        Boolean(loadActiveBackupRestore()) ||
          message.includes("Another backup restore is already in progress"),
      );
      setRestoreProgress(null);
    } finally {
      setBackupBusy(false);
    }
  };

  const handleRestoreFromDrive = async () => {
    if (!restoreCode.trim()) {
      setBackupError("Enter the backup recovery code first.");
      return;
    }
    setBackupBusy(true);
    setBackupError(null);
    setRestoreProgress("Connecting to Google Drive...");
    try {
      const token = await requestGoogleDriveAccessToken();
      const downloaded = await downloadCreatorSpaceBackupFromDrive(token);
      const decrypted = await decryptCreatorSpaceBackup(
        downloaded.backup,
        restoreCode,
      );
      const snapshot = validateCreatorSpaceBackupSnapshot(decrypted);
      setPendingRestoreSnapshot(snapshot);
      setBackupBusy(false);
      await runRestoreSnapshot(snapshot);
    } catch (error) {
      setBackupError(
        error instanceof Error
          ? error.message
          : "Could not read the Google Drive backup.",
      );
      setRestoreProgress(null);
      setHasActiveRestore(Boolean(loadActiveBackupRestore()));
      setBackupBusy(false);
    }
  };

  const handleSyncWithDrive = async () => {
    if (!restoreCode.trim()) {
      setBackupError("Enter the Google Drive backup recovery code first.");
      return;
    }
    setBackupBusy(true);
    setBackupError(null);
    setRestoreProgress("Connecting to Google Drive...");
    try {
      const token = await requestGoogleDriveAccessToken();
      const result = await synchronizeCreatorSpaceWithDrive(
        token,
        restoreCode.trim(),
        {
          onProgress: (progress) => {
            setRestoreProgress(
              progress.completed !== undefined && progress.total !== undefined
                ? `${progress.phase}: ${progress.completed}/${progress.total}`
                : progress.phase,
            );
          },
          confirmRestore: (preview) => {
            const destination =
              preview.mode === "same_space"
                ? "this Creator Space"
                : "this Creator Space as a recovery clone";
            return window.confirm(
              `Drive contains ${preview.quizCount} quiz records and ${preview.participantCount} official participant results that are missing from production. Personal-history records: ${preview.personalAttemptCount}. Restore them into ${destination}?`,
            );
          },
        },
      );
      if (result.status === "conflict") {
        const details = result.conflicts
          .slice(0, 5)
          .map((item) => `${item.kind}: ${item.id} (${item.reason})`)
          .join("; ");
        setBackupError(
          `Sync stopped because records conflict. Neither side was overwritten. ${details}`,
        );
        return;
      }
      setLastBackupAt(result.modifiedTime);
      saveLastBackupAt(result.modifiedTime);
      const refreshed = await apiGetCreatorSpace();
      if (refreshed.space) onSpaceChanged(refreshed.space);
      await Promise.all([loadSpaceDetails(), onRefreshQuizzes()]);
      setSyncCheck({
        revision: refreshed.space?.revision ?? space?.revision ?? 0,
        checkedAt: new Date().toISOString(),
        error: null,
      });
      onToast(
        result.status === "already_synchronized"
          ? "Google Drive and production are already synchronized."
          : "Google Drive and production synchronization completed.",
      );
    } catch (error) {
      setBackupError(
        error instanceof Error
          ? error.message
          : "Synchronization was interrupted. Retry safely after checking both sides.",
      );
    } finally {
      setRestoreProgress(null);
      setRestoreCode("");
      setBackupBusy(false);
    }
  };

  const handleFinishRestoreKeepingPreferences = async () => {
    if (!pendingRestoreSnapshot) return;
    await runRestoreSnapshot(pendingRestoreSnapshot, true);
  };

  const handleCancelBackupRestore = async () => {
    setBackupBusy(true);
    setBackupError(null);
    try {
      await abortActiveCreatorSpaceBackupRestore();
      setHasActiveRestore(false);
      setPendingRestoreSnapshot(null);
      setRestorePreferencesConflict(false);
      setRestoreProgress(null);
      onToast(
        "The unfinished backup restore was cancelled. Existing data was left unchanged.",
      );
    } catch (error) {
      setBackupError(
        error instanceof Error
          ? error.message
          : "Could not cancel the unfinished restore.",
      );
    } finally {
      setBackupBusy(false);
    }
  };

  const handleCopyBackupRecoveryCode = async () => {
    if (!backupRecoveryCode) return;
    try {
      await navigator.clipboard.writeText(backupRecoveryCode);
      onToast(
        "Backup recovery code copied. Save it somewhere separate from Google Drive.",
      );
    } catch {
      setBackupError(
        "Clipboard access failed. Select and copy the recovery code manually.",
      );
    }
  };

  const handleRotateKey = async () => {
    setIsRotatingKey(true);
    try {
      const rotated = await apiRotateSpaceRecoveryKey();
      setConfirmRotateKey(false);
      setOneTimeSaved(false);
      setOneTimeKey({ key: rotated.recoveryKey, context: "rotated" });
    } catch (err) {
      onToast(
        err instanceof Error ? err.message : "Could not rotate recovery key.",
      );
    } finally {
      setIsRotatingKey(false);
    }
  };

  if (isLoading) {
    return (
      <div className="py-12 text-center text-sm text-[var(--color-muted)]">
        Checking Creator Space...
      </div>
    );
  }

  // One-time recovery key display (shown after creation or rotation)
  if (oneTimeKey) {
    return (
      <div className="mx-auto max-w-2xl pb-16 pt-6 sm:pt-10">
        <section className="animate-rise rounded-xl border border-[var(--color-hairline)] bg-[var(--color-surface)] p-6 sm:p-8">
          <p className="text-xs font-semibold text-[var(--color-emerald-ink)]">
            {oneTimeKey.context === "created"
              ? "Creator Space created"
              : "Recovery key rotated"}
          </p>
          <h1 className="font-display mt-2 text-3xl font-bold tracking-tight text-[var(--color-ink)]">
            Save your Creator Space recovery key
          </h1>
          <p className="mt-2 text-sm leading-relaxed text-[var(--color-muted)]">
            This key is shown <strong>only once</strong>. We store only a secure
            hash and cannot recover or email it to you later.{" "}
            {oneTimeKey.context === "rotated" &&
              "Your previous recovery key is now invalid."}
          </p>

          <div className="mt-6 rounded-lg border border-[var(--color-hairline)] bg-[var(--color-paper)] p-4">
            <p className="text-xs font-medium text-[var(--color-muted)]">
              Creator Space recovery key (distinct from per-quiz FC-* codes)
            </p>
            <p
              data-testid="space-recovery-key-value"
              className="mt-2 break-all font-mono text-base font-bold tracking-wide text-[var(--color-ink)] sm:text-lg"
            >
              {oneTimeKey.key}
            </p>
            <button
              type="button"
              onClick={() =>
                copyText(oneTimeKey.key, () => {
                  setCopiedKey(true);
                  window.setTimeout(() => setCopiedKey(false), 1800);
                })
              }
              className="mt-4 inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-[var(--color-hairline)] bg-[var(--color-surface)] px-4 py-2 text-xs font-semibold text-[var(--color-ink)] transition-colors hover:border-[var(--color-hover-border)]"
            >
              {copiedKey ? (
                <>
                  <Check
                    className="h-3.5 w-3.5 text-[var(--color-emerald-ink)]"
                    aria-hidden="true"
                  />
                  Key copied
                </>
              ) : (
                <>
                  <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                  Copy recovery key
                </>
              )}
            </button>
          </div>

          <div className="mt-5 flex items-start gap-2.5 text-xs leading-relaxed text-[var(--color-muted)]">
            <ShieldAlert
              className="mt-0.5 h-4 w-4 shrink-0 text-[var(--color-ink)]"
              aria-hidden="true"
            />
            <span>
              Store this in your password manager or another safe place. Anyone
              with this key can link a new device to your Creator Space.
            </span>
          </div>

          <label className="mt-6 flex cursor-pointer items-center gap-2.5 text-sm font-medium text-[var(--color-ink)]">
            <input
              type="checkbox"
              checked={oneTimeSaved}
              onChange={(e) => setOneTimeSaved(e.target.checked)}
              className="h-4 w-4 accent-[var(--color-cobalt)]"
            />
            I have saved my Creator Space recovery key safely.
          </label>

          <div className="mt-6 flex justify-end border-t border-[var(--color-hairline)] pt-5">
            <button
              type="button"
              disabled={!oneTimeSaved}
              onClick={() => {
                const pending = oneTimeKey.pendingSpace;
                setOneTimeKey(null);
                if (pending) {
                  onSpaceChanged(pending);
                } else {
                  void loadSpaceDetails();
                }
              }}
              className="cursor-pointer rounded-lg bg-[var(--color-cobalt)] px-5 py-2.5 text-sm font-semibold text-[var(--color-on-cobalt)] transition-colors hover:bg-[var(--color-cobalt-hover)] disabled:cursor-not-allowed disabled:opacity-50"
            >
              Continue to Creator Space
            </button>
          </div>
        </section>
      </div>
    );
  }

  // Unauthenticated onboarding view
  if (!space) {
    const msLeft = activePairing
      ? Math.max(0, Date.parse(activePairing.expiresAt) - pairingNow)
      : 0;

    return (
      <div className="mx-auto max-w-3xl space-y-8 pb-16 pt-6 sm:pt-10">
        <div>
          <h1 className="font-display text-3xl font-bold tracking-tight text-[var(--color-ink)]">
            {EN_COPY.space.title}
          </h1>
          <p className="mt-1.5 text-sm text-[var(--color-muted)] sm:text-base">
            {EN_COPY.space.subtitle}
          </p>
        </div>

        <div
          role="tablist"
          aria-label="Creator Space setup options"
          className="inline-flex flex-wrap gap-1 rounded-lg bg-[var(--color-surface-muted)] p-1"
        >
          {(
            [
              { id: "create", label: "Create Space" },
              { id: "link", label: "Link This Device" },
              { id: "recover", label: "Recover Space" },
            ] as const
          ).map((item) => (
            <button
              key={item.id}
              type="button"
              role="tab"
              aria-selected={unauthTab === item.id}
              onClick={() => {
                setUnauthTab(item.id);
                setCreateError(null);
                setRecoverError(null);
                setPairingError(null);
              }}
              className={`cursor-pointer rounded-md px-3.5 py-2 text-xs font-semibold transition-colors whitespace-nowrap ${
                unauthTab === item.id
                  ? "bg-[var(--color-surface)] text-[var(--color-ink)] shadow-xs"
                  : "text-[var(--color-muted)] hover:text-[var(--color-ink)]"
              }`}
            >
              {item.label}
            </button>
          ))}
        </div>

        {unauthTab === "create" && (
          <form
            onSubmit={(e) => void handleCreateSpace(e)}
            className="space-y-5 rounded-xl border border-[var(--color-hairline)] bg-[var(--color-surface)] p-6 sm:p-8"
          >
            <div>
              <h2 className="font-display text-xl font-bold text-[var(--color-ink)]">
                Start an accountless Creator Space
              </h2>
              <p className="mt-1 text-sm text-[var(--color-muted)]">
                No email, phone number, or password. You will receive one
                high-entropy recovery key and can link additional browsers with
                a short-lived QR code or manual pairing code.
              </p>
            </div>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div>
                <label
                  htmlFor="space-device-label"
                  className="block text-sm font-medium text-[var(--color-ink)]"
                >
                  This device name (optional)
                </label>
                <input
                  id="space-device-label"
                  type="text"
                  maxLength={48}
                  value={newDeviceLabel}
                  onChange={(e) => setNewDeviceLabel(e.target.value)}
                  placeholder="e.g. Work Laptop or My Phone"
                  className="mt-1.5 w-full rounded-lg border border-[var(--color-hairline)] bg-[var(--color-paper)] px-3.5 py-2.5 text-sm text-[var(--color-ink)] placeholder:text-[var(--color-placeholder)] focus:border-[var(--color-cobalt)] focus:bg-[var(--color-surface)] focus:outline-none"
                />
              </div>
              <div>
                <label
                  htmlFor="space-default-name"
                  className="block text-sm font-medium text-[var(--color-ink)]"
                >
                  Saved display name (optional)
                </label>
                <input
                  id="space-default-name"
                  type="text"
                  maxLength={32}
                  value={newCreatorName}
                  onChange={(e) => setNewCreatorName(e.target.value)}
                  placeholder="e.g. Maya"
                  className="mt-1.5 w-full rounded-lg border border-[var(--color-hairline)] bg-[var(--color-paper)] px-3.5 py-2.5 text-sm text-[var(--color-ink)] placeholder:text-[var(--color-placeholder)] focus:border-[var(--color-cobalt)] focus:bg-[var(--color-surface)] focus:outline-none"
                />
              </div>
            </div>

            {turnstileEnabled && (
              <TurnstileWidget
                action="create_creator_space"
                resetKey={createTurnstileReset}
                onToken={setCreateTurnstile}
              />
            )}

            {createError && (
              <p
                role="alert"
                className="text-sm font-medium text-[var(--color-crimson-ink)]"
              >
                {createError}
              </p>
            )}

            <button
              type="submit"
              disabled={isCreating || (turnstileEnabled && !createTurnstile)}
              className="cursor-pointer rounded-lg bg-[var(--color-cobalt)] px-5 py-2.5 text-sm font-semibold text-[var(--color-on-cobalt)] transition-colors hover:bg-[var(--color-cobalt-hover)] disabled:cursor-not-allowed disabled:opacity-60"
            >
              {isCreating ? "Creating Space..." : "Create Creator Space"}
            </button>
          </form>
        )}

        {unauthTab === "link" && (
          <section className="space-y-5 rounded-xl border border-[var(--color-hairline)] bg-[var(--color-surface)] p-6 sm:p-8">
            <div>
              <h2 className="font-display text-xl font-bold text-[var(--color-ink)]">
                Link this device from an existing one
              </h2>
              <p className="mt-1 text-sm text-[var(--color-muted)]">
                Generate a short-lived 2-minute code, then explicitly approve it
                from a device already signed in to your Creator Space. Scanning
                or entering the code alone never grants access.
              </p>
            </div>

            {!activePairing ||
            pairingStatus === "expired" ||
            pairingStatus === "rejected" ? (
              <div className="space-y-4">
                {pairingStatus === "expired" && (
                  <p className="rounded-lg border border-[var(--color-crimson-ink)]/30 bg-[var(--color-crimson-soft)] px-3.5 py-2.5 text-xs font-medium text-[var(--color-crimson-ink)]">
                    The previous pairing request expired. Generate a fresh code
                    to continue.
                  </p>
                )}
                {pairingStatus === "rejected" && (
                  <p className="rounded-lg border border-[var(--color-crimson-ink)]/30 bg-[var(--color-crimson-soft)] px-3.5 py-2.5 text-xs font-medium text-[var(--color-crimson-ink)]">
                    The pairing request was declined by the authorized device.
                  </p>
                )}
                <div className="max-w-sm">
                  <label
                    htmlFor="pair-device-label"
                    className="block text-sm font-medium text-[var(--color-ink)]"
                  >
                    Label for this device (optional)
                  </label>
                  <input
                    id="pair-device-label"
                    type="text"
                    maxLength={48}
                    value={pairLabel}
                    onChange={(e) => setPairLabel(e.target.value)}
                    placeholder="e.g. Android Phone"
                    className="mt-1.5 w-full rounded-lg border border-[var(--color-hairline)] bg-[var(--color-paper)] px-3.5 py-2.5 text-sm text-[var(--color-ink)] placeholder:text-[var(--color-placeholder)] focus:border-[var(--color-cobalt)] focus:bg-[var(--color-surface)] focus:outline-none"
                  />
                </div>
                {pairingError && (
                  <p
                    role="alert"
                    className="text-sm font-medium text-[var(--color-crimson-ink)]"
                  >
                    {pairingError}
                  </p>
                )}
                <button
                  type="button"
                  disabled={pairingStatus === "starting"}
                  onClick={() => void handleStartPairing()}
                  className="cursor-pointer rounded-lg bg-[var(--color-cobalt)] px-5 py-2.5 text-sm font-semibold text-[var(--color-on-cobalt)] transition-colors hover:bg-[var(--color-cobalt-hover)] disabled:opacity-60"
                >
                  {pairingStatus === "starting"
                    ? "Generating..."
                    : "Generate Pairing Code"}
                </button>
              </div>
            ) : (
              <div className="grid grid-cols-1 items-center gap-6 sm:grid-cols-2">
                <div className="flex flex-col items-center gap-3">
                  <QrCodeSvg value={activePairing.qrPayload} size={196} />
                  <p className="text-xs text-[var(--color-muted)] tabular-nums">
                    Expires in {formatCountdown(msLeft)}
                  </p>
                </div>
                <div className="space-y-4">
                  <div className="rounded-lg border border-[var(--color-hairline)] bg-[var(--color-paper)] p-4">
                    <p className="text-xs font-medium text-[var(--color-muted)]">
                      Manual pairing code
                    </p>
                    <p
                      data-testid="pairing-confirmation-code"
                      className="mt-1 font-mono text-2xl font-bold tracking-widest text-[var(--color-ink)] tabular-nums"
                    >
                      {activePairing.confirmationCode}
                    </p>
                  </div>
                  <p className="text-xs leading-relaxed text-[var(--color-muted)]">
                    Open <strong>Creator Space → Link Device</strong> on your
                    authorized device, enter the code above (or paste the QR
                    pairing string), and approve it.
                  </p>
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      onClick={() =>
                        copyText(activePairing.qrPayload, () => {
                          setCopiedPayload(true);
                          window.setTimeout(
                            () => setCopiedPayload(false),
                            1800,
                          );
                        })
                      }
                      className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-[var(--color-hairline)] bg-[var(--color-surface)] px-3.5 py-2 text-xs font-semibold text-[var(--color-ink)] hover:border-[var(--color-hover-border)]"
                    >
                      <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                      {copiedPayload ? "Copied QR text" : "Copy QR text"}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setActivePairing(null);
                        setPairingStatus("idle");
                      }}
                      className="cursor-pointer rounded-lg px-3.5 py-2 text-xs font-medium text-[var(--color-muted)] hover:bg-[var(--color-paper)] hover:text-[var(--color-ink)]"
                    >
                      Cancel
                    </button>
                  </div>
                </div>
              </div>
            )}
          </section>
        )}

        {unauthTab === "recover" && (
          <form
            onSubmit={(e) => void handleRecoverSpace(e)}
            className="space-y-5 rounded-xl border border-[var(--color-hairline)] bg-[var(--color-surface)] p-6 sm:p-8"
          >
            <div>
              <h2 className="font-display text-xl font-bold text-[var(--color-ink)]">
                Recover your Creator Space
              </h2>
              <p className="mt-1 text-sm text-[var(--color-muted)]">
                Lost access to all linked devices? Enter your{" "}
                <span className="font-mono">FCS-...</span> recovery key. This
                adds your current browser as a new device without silently
                signing out other active devices.
              </p>
            </div>

            <div className="space-y-4">
              <div>
                <label
                  htmlFor="recover-space-key"
                  className="block text-sm font-medium text-[var(--color-ink)]"
                >
                  Creator Space recovery key
                </label>
                <input
                  id="recover-space-key"
                  type="password"
                  autoComplete="off"
                  value={recoverKeyInput}
                  onChange={(e) => setRecoverKeyInput(e.target.value)}
                  placeholder="FCS-XXXX-XXXX-..."
                  className="mt-1.5 w-full rounded-lg border border-[var(--color-hairline)] bg-[var(--color-paper)] px-3.5 py-2.5 font-mono text-sm text-[var(--color-ink)] placeholder:font-sans placeholder:text-[var(--color-placeholder)] focus:border-[var(--color-cobalt)] focus:bg-[var(--color-surface)] focus:outline-none"
                />
              </div>
              <div className="max-w-sm">
                <label
                  htmlFor="recover-device-label"
                  className="block text-sm font-medium text-[var(--color-ink)]"
                >
                  Name this device (optional)
                </label>
                <input
                  id="recover-device-label"
                  type="text"
                  maxLength={48}
                  value={recoverDeviceLabel}
                  onChange={(e) => setRecoverDeviceLabel(e.target.value)}
                  placeholder="e.g. New Laptop"
                  className="mt-1.5 w-full rounded-lg border border-[var(--color-hairline)] bg-[var(--color-paper)] px-3.5 py-2.5 text-sm text-[var(--color-ink)] placeholder:text-[var(--color-placeholder)] focus:border-[var(--color-cobalt)] focus:bg-[var(--color-surface)] focus:outline-none"
                />
              </div>
            </div>

            {turnstileEnabled && (
              <TurnstileWidget
                action="creator_space_recover"
                resetKey={recoverTurnstileReset}
                onToken={setRecoverTurnstile}
              />
            )}

            {recoverError && (
              <p
                role="alert"
                className="text-sm font-medium text-[var(--color-crimson-ink)]"
              >
                {recoverError}
              </p>
            )}

            <button
              type="submit"
              disabled={isRecovering || (turnstileEnabled && !recoverTurnstile)}
              className="cursor-pointer rounded-lg bg-[var(--color-cobalt)] px-5 py-2.5 text-sm font-semibold text-[var(--color-on-cobalt)] transition-colors hover:bg-[var(--color-cobalt-hover)] disabled:cursor-not-allowed disabled:opacity-60"
            >
              {isRecovering ? "Recovering..." : "Recover Access"}
            </button>
          </form>
        )}
      </div>
    );
  }

  // Authenticated Creator Space Hub
  return (
    <div className="space-y-8 pb-16 pt-6 sm:pt-10">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <p className="inline-flex items-center gap-1.5 text-xs font-semibold text-[var(--color-emerald-ink)]">
            <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
            Creator Space synced
          </p>
          <h1 className="font-display mt-1 text-3xl font-bold tracking-tight text-[var(--color-ink)]">
            {EN_COPY.space.title}
          </h1>
          <p className="mt-1 text-sm text-[var(--color-muted)] tabular-nums">
            {space.quizCount} {space.quizCount === 1 ? "quiz" : "quizzes"} ·{" "}
            {space.activeDeviceCount} active{" "}
            {space.activeDeviceCount === 1 ? "device" : "devices"} · This
            device: {space.currentDevice.label}
          </p>
        </div>

        <button
          type="button"
          onClick={onCreateQuiz}
          className="inline-flex cursor-pointer items-center gap-1.5 self-start rounded-lg bg-[var(--color-cobalt)] px-4 py-2.5 text-sm font-semibold text-[var(--color-on-cobalt)] transition-colors hover:bg-[var(--color-cobalt-hover)] sm:self-auto"
        >
          <Plus className="h-4 w-4" aria-hidden="true" />
          New Quiz
        </button>
      </div>

      {postRecoveryBanner && (
        <div className="flex flex-col gap-3 rounded-xl border border-[var(--color-cobalt)]/30 bg-[var(--color-cobalt-soft)] p-4 text-sm text-[var(--color-ink)] sm:flex-row sm:items-center sm:justify-between">
          <span>
            Space recovered. Existing devices were not signed out automatically
            — review your linked devices and revoke any you no longer use.
          </span>
          <button
            type="button"
            onClick={() => setPostRecoveryBanner(false)}
            className="shrink-0 cursor-pointer rounded-lg border border-[var(--color-hairline)] bg-[var(--color-surface)] px-3 py-1.5 text-xs font-semibold text-[var(--color-ink)]"
          >
            Dismiss
          </button>
        </div>
      )}

      <div
        role="tablist"
        aria-label="Creator Space sections"
        className="grid w-full grid-cols-3 gap-1 rounded-lg bg-[var(--color-surface-muted)] p-1 sm:inline-flex sm:w-auto"
      >
        {(
          [
            { id: "quizzes", label: "Quizzes", mobileLabel: "Quizzes" },
            { id: "devices", label: "Devices", mobileLabel: "Devices" },
            { id: "pair", label: "Link Device", mobileLabel: "Link" },
            { id: "claim", label: "Claim Legacy", mobileLabel: "Claim" },
            { id: "import", label: "Import Local", mobileLabel: "Import" },
            {
              id: "settings",
              label: "Recovery & Settings",
              mobileLabel: "Settings",
            },
          ] as const
        ).map((item) => (
          <button
            key={item.id}
            type="button"
            role="tab"
            aria-selected={authTab === item.id}
            onClick={() => setAuthTab(item.id)}
            className={`cursor-pointer rounded-md px-2 py-2 text-center text-xs font-semibold transition-colors whitespace-nowrap sm:px-3 ${
              authTab === item.id
                ? "bg-[var(--color-surface)] text-[var(--color-ink)] shadow-xs"
                : "text-[var(--color-muted)] hover:text-[var(--color-ink)]"
            }`}
          >
            <span className="sm:hidden">{item.mobileLabel}</span>
            <span className="hidden sm:inline">{item.label}</span>
          </button>
        ))}
      </div>

      {detailsError && (
        <div
          role="alert"
          className="rounded-xl border border-[var(--color-crimson-ink)]/30 bg-[var(--color-crimson-soft)] px-4 py-3 text-sm font-medium text-[var(--color-crimson-ink)]"
        >
          {detailsError}
        </div>
      )}

      {authTab === "quizzes" &&
        (isLoadingDetails ? (
          <div className="rounded-xl border border-[var(--color-hairline)] bg-[var(--color-surface)] p-10 text-center text-sm text-[var(--color-muted)]">
            Loading synced quizzes...
          </div>
        ) : spaceQuizzes.length === 0 ? (
          <section className="rounded-xl border border-[var(--color-hairline)] bg-[var(--color-surface)] p-10 text-center">
            <h2 className="font-display text-xl font-bold text-[var(--color-ink)]">
              No quizzes in this Creator Space yet
            </h2>
            <p className="mx-auto mt-2 max-w-md text-sm text-[var(--color-muted)]">
              New quizzes you create while signed in here sync automatically. To
              bring in an older quiz, open the Claim Legacy tab.
            </p>
            <div className="mt-6 flex flex-wrap justify-center gap-3">
              <button
                type="button"
                onClick={onCreateQuiz}
                className="cursor-pointer rounded-lg bg-[var(--color-cobalt)] px-4 py-2.5 text-sm font-semibold text-[var(--color-on-cobalt)] hover:bg-[var(--color-cobalt-hover)]"
              >
                Create Quiz
              </button>
              <button
                type="button"
                onClick={() => setAuthTab("claim")}
                className="cursor-pointer rounded-lg border border-[var(--color-hairline)] bg-[var(--color-surface)] px-4 py-2.5 text-sm font-semibold text-[var(--color-ink)] hover:border-[var(--color-hover-border)]"
              >
                Claim Legacy Quiz
              </button>
            </div>
          </section>
        ) : (
          <section className="divide-y divide-[var(--color-hairline)] overflow-hidden rounded-xl border border-[var(--color-hairline)] bg-[var(--color-surface)]">
            {spaceQuizzes.map((quiz) => (
              <div
                key={quiz.id}
                className="flex flex-col gap-4 p-5 sm:flex-row sm:items-center sm:justify-between"
              >
                <div className="min-w-0">
                  <p className="text-xs text-[var(--color-muted)] tabular-nums">
                    {quiz.category} ·{" "}
                    {quiz.isPublic ? "Public" : "Private link"} ·{" "}
                    {quiz.submissionCount ?? 0} submissions
                    {quiz.revision ? ` · rev ${quiz.revision}` : ""}
                  </p>
                  <h2 className="font-display mt-1 truncate text-lg font-bold text-[var(--color-ink)]">
                    {quiz.title}
                  </h2>
                </div>
                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() => onManageQuiz(quiz)}
                    className="cursor-pointer rounded-lg bg-[var(--color-cobalt)] px-3.5 py-2 text-xs font-semibold text-[var(--color-on-cobalt)] hover:bg-[var(--color-cobalt-hover)]"
                  >
                    Manage
                  </button>
                  <button
                    type="button"
                    onClick={() => onCopyLink(quiz)}
                    className="inline-flex cursor-pointer items-center gap-1 rounded-lg border border-[var(--color-hairline)] px-3 py-2 text-xs font-medium text-[var(--color-ink)] hover:bg-[var(--color-paper)]"
                  >
                    <Link2 className="h-3.5 w-3.5" aria-hidden="true" />
                    Share
                  </button>
                  <button
                    type="button"
                    onClick={() => onPlayQuiz(quiz)}
                    className="cursor-pointer rounded-lg px-2.5 py-2 text-xs font-medium text-[var(--color-muted)] hover:bg-[var(--color-paper)] hover:text-[var(--color-ink)]"
                  >
                    Preview
                  </button>
                </div>
              </div>
            ))}
          </section>
        ))}

      {authTab === "devices" && (
        <section className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 className="font-display text-xl font-bold text-[var(--color-ink)]">
              Linked devices
            </h2>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={busyDeviceId !== null}
                onClick={() => void handleRevokeOthers()}
                className="cursor-pointer rounded-lg border border-[var(--color-hairline)] bg-[var(--color-surface)] px-3 py-2 text-xs font-semibold text-[var(--color-ink)] hover:border-[var(--color-hover-border)] disabled:opacity-50"
              >
                Revoke other devices
              </button>
              {!confirmRevokeAll ? (
                <button
                  type="button"
                  disabled={busyDeviceId !== null}
                  onClick={() => setConfirmRevokeAll(true)}
                  className="cursor-pointer rounded-lg px-3 py-2 text-xs font-medium text-[var(--color-muted)] hover:bg-[var(--color-crimson-soft)] hover:text-[var(--color-crimson-ink)]"
                >
                  Revoke all
                </button>
              ) : (
                <div className="flex items-center gap-2 rounded-lg border border-[var(--color-crimson-ink)]/30 bg-[var(--color-crimson-soft)] px-3 py-1.5 text-xs">
                  <span className="font-medium text-[var(--color-crimson-ink)]">
                    Sign out every device?
                  </span>
                  <button
                    type="button"
                    disabled={busyDeviceId !== null}
                    onClick={() => void handleRevokeAll()}
                    className="cursor-pointer rounded bg-[var(--color-crimson-ink)] px-2 py-1 font-semibold text-[var(--color-on-crimson)]"
                  >
                    Confirm
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmRevokeAll(false)}
                    className="cursor-pointer px-1.5 py-1 text-[var(--color-ink)]"
                  >
                    Cancel
                  </button>
                </div>
              )}
            </div>
          </div>

          <div className="divide-y divide-[var(--color-hairline)] overflow-hidden rounded-xl border border-[var(--color-hairline)] bg-[var(--color-surface)]">
            {devices.map((device) => {
              const Icon = isMobileSummary(device.deviceSummary)
                ? Smartphone
                : Laptop;
              const isEditing = renamingId === device.id;
              return (
                <div
                  key={device.id}
                  className="flex flex-col gap-3 p-5 sm:flex-row sm:items-center sm:justify-between"
                >
                  <div className="flex min-w-0 items-start gap-3">
                    <Icon
                      className="mt-0.5 h-5 w-5 shrink-0 text-[var(--color-muted)]"
                      aria-hidden="true"
                    />
                    <div className="min-w-0">
                      {isEditing ? (
                        <div className="flex flex-wrap items-center gap-2">
                          <input
                            type="text"
                            maxLength={48}
                            value={renameDraft}
                            onChange={(e) => setRenameDraft(e.target.value)}
                            className="rounded-lg border border-[var(--color-hairline)] bg-[var(--color-paper)] px-2.5 py-1.5 text-sm text-[var(--color-ink)] focus:border-[var(--color-cobalt)] focus:outline-none"
                          />
                          <button
                            type="button"
                            disabled={busyDeviceId === device.id}
                            onClick={() => void handleRenameDevice(device.id)}
                            className="cursor-pointer rounded-lg bg-[var(--color-cobalt)] px-2.5 py-1.5 text-xs font-semibold text-[var(--color-on-cobalt)]"
                          >
                            Save
                          </button>
                          <button
                            type="button"
                            onClick={() => setRenamingId(null)}
                            className="cursor-pointer px-2 py-1.5 text-xs text-[var(--color-muted)]"
                          >
                            Cancel
                          </button>
                        </div>
                      ) : (
                        <p className="font-semibold text-[var(--color-ink)]">
                          {device.label}{" "}
                          {device.isCurrent && (
                            <span className="ml-1.5 text-xs font-semibold text-[var(--color-cobalt)]">
                              (This device)
                            </span>
                          )}
                          {device.status === "revoked" && (
                            <span className="ml-1.5 text-xs font-semibold text-[var(--color-crimson-ink)]">
                              (Revoked)
                            </span>
                          )}
                          {device.status === "expired" && (
                            <span className="ml-1.5 text-xs font-semibold text-[var(--color-muted)]">
                              (Session expired)
                            </span>
                          )}
                        </p>
                      )}
                      <p className="mt-0.5 text-xs text-[var(--color-muted)]">
                        {device.deviceSummary} · Last active{" "}
                        {formatRelativeDate(device.lastSeenAt)}
                        {device.status === "active" && device.expiresAt && (
                          <>
                            {" "}
                            · Session expires{" "}
                            {formatRelativeDate(device.expiresAt)}
                          </>
                        )}
                      </p>
                    </div>
                  </div>

                  {device.status === "active" && !isEditing && (
                    <div className="flex shrink-0 items-center gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          setRenamingId(device.id);
                          setRenameDraft(device.label);
                        }}
                        className="cursor-pointer rounded-lg border border-[var(--color-hairline)] px-3 py-1.5 text-xs font-medium text-[var(--color-ink)] hover:bg-[var(--color-paper)]"
                      >
                        Rename
                      </button>
                      <button
                        type="button"
                        disabled={busyDeviceId === device.id}
                        onClick={() => void handleRevokeDevice(device)}
                        className="inline-flex cursor-pointer items-center gap-1 rounded-lg px-3 py-1.5 text-xs font-medium text-[var(--color-muted)] hover:bg-[var(--color-crimson-soft)] hover:text-[var(--color-crimson-ink)] disabled:opacity-50"
                      >
                        <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                        Revoke
                      </button>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </section>
      )}

      {authTab === "pair" && (
        <section className="space-y-5 rounded-xl border border-[var(--color-hairline)] bg-[var(--color-surface)] p-6 sm:p-8">
          <div>
            <h2 className="font-display text-xl font-bold text-[var(--color-ink)]">
              Approve a new device
            </h2>
            <p className="mt-1 text-sm text-[var(--color-muted)]">
              Open <strong>Creator Space → Link This Device</strong> on your
              phone or desktop to generate a 2-minute code, then enter that code
              (or paste its QR pairing string) below to review it before
              approving.
            </p>
          </div>

          <form
            onSubmit={(e) => void handleInspectPairing(e)}
            className="flex flex-col gap-3 sm:flex-row"
          >
            <input
              type="text"
              aria-label="Pairing code or QR text"
              value={approveInput}
              onChange={(e) => setApproveInput(e.target.value)}
              placeholder="e.g. ABC-234 or fc-pair-v1:..."
              className="flex-1 rounded-lg border border-[var(--color-hairline)] bg-[var(--color-paper)] px-3.5 py-2.5 font-mono text-sm text-[var(--color-ink)] placeholder:font-sans placeholder:text-[var(--color-placeholder)] focus:border-[var(--color-cobalt)] focus:bg-[var(--color-surface)] focus:outline-none"
            />
            <button
              type="submit"
              disabled={isInspecting}
              className="cursor-pointer rounded-lg bg-[var(--color-ink)] px-5 py-2.5 text-sm font-semibold text-[var(--color-paper)] hover:opacity-90 disabled:opacity-60"
            >
              {isInspecting ? "Checking..." : "Review Request"}
            </button>
          </form>

          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => {
                setIsQrScannerOpen(true);
                setApproveError(null);
                setApproveMessage(null);
                setInspectedPairing(null);
              }}
              className="cursor-pointer rounded-lg border border-[var(--color-hairline)] bg-[var(--color-paper)] px-4 py-2 text-xs font-semibold text-[var(--color-ink)] hover:bg-[var(--color-surface-muted)]"
            >
              Scan QR with camera
            </button>
          </div>

          {isQrScannerOpen && (
            <QrScanner
              onScan={handleQrScan}
              onClose={() => setIsQrScannerOpen(false)}
            />
          )}

          {approveError && (
            <p
              role="alert"
              className="text-sm font-medium text-[var(--color-crimson-ink)]"
            >
              {approveError}
            </p>
          )}
          {approveMessage && (
            <p className="rounded-lg border border-[var(--color-emerald-ink)]/30 bg-[var(--color-emerald-soft)] px-4 py-3 text-sm font-medium text-[var(--color-emerald-ink)]">
              {approveMessage}
            </p>
          )}

          {inspectedPairing && (
            <div className="space-y-4 rounded-xl border border-[var(--color-cobalt)]/40 bg-[var(--color-cobalt-soft)] p-5">
              <div>
                <p className="text-xs font-semibold text-[var(--color-cobalt)]">
                  Confirm device details match
                </p>
                <p className="mt-1 font-display text-lg font-bold text-[var(--color-ink)]">
                  {inspectedPairing.requesterLabel}
                </p>
                <p className="text-xs text-[var(--color-muted)]">
                  {inspectedPairing.requesterDeviceSummary} · Code:{" "}
                  <span className="font-mono font-semibold text-[var(--color-ink)]">
                    {inspectedPairing.confirmationCode}
                  </span>
                </p>
              </div>
              <div className="flex flex-wrap gap-2.5">
                <button
                  type="button"
                  disabled={isDeciding}
                  onClick={() => void handleDecidePairing("approve")}
                  className="cursor-pointer rounded-lg bg-[var(--color-cobalt)] px-4 py-2 text-xs font-semibold text-[var(--color-on-cobalt)] hover:bg-[var(--color-cobalt-hover)] disabled:opacity-60"
                >
                  Approve Device
                </button>
                <button
                  type="button"
                  disabled={isDeciding}
                  onClick={() => void handleDecidePairing("reject")}
                  className="cursor-pointer rounded-lg border border-[var(--color-hairline)] bg-[var(--color-surface)] px-4 py-2 text-xs font-semibold text-[var(--color-crimson-ink)] hover:bg-[var(--color-crimson-soft)] disabled:opacity-60"
                >
                  Reject
                </button>
              </div>
            </div>
          )}
        </section>
      )}

      {authTab === "claim" && (
        <form
          onSubmit={(e) => void handleClaimQuiz(e)}
          className="space-y-5 rounded-xl border border-[var(--color-hairline)] bg-[var(--color-surface)] p-6 sm:p-8"
        >
          <div>
            <h2 className="font-display text-xl font-bold text-[var(--color-ink)]">
              Claim an existing quiz into this Space
            </h2>
            <p className="mt-1 text-sm text-[var(--color-muted)]">
              FriendCheck never auto-merges quizzes from your browser cookies.
              Claim one quiz at a time using its share link and recovery code
              (or an active browser session for that quiz). Existing per-quiz
              recovery codes keep working.
            </p>
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label
                htmlFor="claim-slug"
                className="block text-sm font-medium text-[var(--color-ink)]"
              >
                Quiz link or code
              </label>
              <input
                id="claim-slug"
                type="text"
                value={claimSlugInput}
                onChange={(e) => setClaimSlugInput(e.target.value)}
                placeholder="Paste quiz link or slug"
                className="mt-1.5 w-full rounded-lg border border-[var(--color-hairline)] bg-[var(--color-paper)] px-3.5 py-2.5 text-sm text-[var(--color-ink)] placeholder:text-[var(--color-placeholder)] focus:border-[var(--color-cobalt)] focus:bg-[var(--color-surface)] focus:outline-none"
              />
            </div>
            <div>
              <label
                htmlFor="claim-recovery-code"
                className="block text-sm font-medium text-[var(--color-ink)]"
              >
                Per-quiz recovery code (optional if unlocked here)
              </label>
              <input
                id="claim-recovery-code"
                type="password"
                autoComplete="off"
                value={claimRecoveryCode}
                onChange={(e) => setClaimRecoveryCode(e.target.value)}
                placeholder="FC-XXXX-XXXX-XXXX"
                className="mt-1.5 w-full rounded-lg border border-[var(--color-hairline)] bg-[var(--color-paper)] px-3.5 py-2.5 font-mono text-sm text-[var(--color-ink)] placeholder:font-sans placeholder:text-[var(--color-placeholder)] focus:border-[var(--color-cobalt)] focus:bg-[var(--color-surface)] focus:outline-none"
              />
            </div>
          </div>

          <label className="flex cursor-pointer items-center gap-2.5 text-sm text-[var(--color-ink)]">
            <input
              type="checkbox"
              checked={claimConfirmed}
              onChange={(e) => setClaimConfirmed(e.target.checked)}
              className="h-4 w-4 accent-[var(--color-cobalt)]"
            />
            I confirm this quiz belongs to me and should be linked to this
            Creator Space.
          </label>

          {claimError && (
            <p
              role="alert"
              className="text-sm font-medium text-[var(--color-crimson-ink)]"
            >
              {claimError}
            </p>
          )}
          {claimResult && (
            <p className="rounded-lg border border-[var(--color-emerald-ink)]/30 bg-[var(--color-emerald-soft)] px-4 py-3 text-sm font-medium text-[var(--color-emerald-ink)]">
              {claimResult}
            </p>
          )}

          <button
            type="submit"
            disabled={isClaiming}
            className="cursor-pointer rounded-lg bg-[var(--color-cobalt)] px-5 py-2.5 text-sm font-semibold text-[var(--color-on-cobalt)] hover:bg-[var(--color-cobalt-hover)] disabled:opacity-60"
          >
            {isClaiming ? "Claiming..." : "Claim Quiz"}
          </button>
        </form>
      )}

      {authTab === "import" && (
        <section className="space-y-5 rounded-xl border border-[var(--color-hairline)] bg-[var(--color-surface)] p-6 sm:p-8">
          <div>
            <h2 className="font-display text-xl font-bold text-[var(--color-ink)]">
              Import browser-local data
            </h2>
            <p className="mt-1 text-sm text-[var(--color-muted)]">
              Review what is currently stored in this browser before importing.
              Nothing is imported automatically, and personal participant plays
              stay strictly separate from creator-side quiz submissions.
            </p>
          </div>

          <div className="divide-y divide-[var(--color-hairline)] rounded-lg border border-[var(--color-hairline)] bg-[var(--color-paper)]">
            <label className="flex items-start gap-3 p-4">
              <input
                type="checkbox"
                disabled={!localSnapshot.savedName}
                checked={Boolean(localSnapshot.savedName) && importPrefSelected}
                onChange={(e) => setImportPrefSelected(e.target.checked)}
                className="mt-0.5 h-4 w-4 accent-[var(--color-cobalt)]"
              />
              <div className="text-sm">
                <p className="font-semibold text-[var(--color-ink)]">
                  Saved display name
                </p>
                <p className="text-xs text-[var(--color-muted)]">
                  {localSnapshot.savedName
                    ? `Found "${localSnapshot.savedName}" (will not overwrite an existing Space preference).`
                    : "No saved display name in this browser."}
                </p>
              </div>
            </label>

            <div className="space-y-3 p-4 text-sm">
              <label className="flex items-start gap-2.5">
                <input
                  type="checkbox"
                  checked={importAttemptsSelected}
                  disabled={
                    !space.preferences.syncPersonalHistory ||
                    localSnapshot.localAttempts.length === 0
                  }
                  onChange={(event) =>
                    setImportAttemptsSelected(event.target.checked)
                  }
                  className="mt-0.5 h-4 w-4 accent-[var(--color-cobalt)]"
                />
                <span>
                  <span className="block font-semibold text-[var(--color-ink)]">
                    Import personal attempt history (
                    {localSnapshot.localAttempts.length})
                  </span>
                  <span className="mt-0.5 block text-xs text-[var(--color-muted)]">
                    This browser may be shared. Import only if these attempts
                    belong to you. These records remain separate from official
                    participant submissions and leaderboards.
                  </span>
                </span>
              </label>
              {localSnapshot.localAttempts.length > 0 && (
                <ul className="space-y-1 rounded-md bg-[var(--color-paper)] p-3 text-xs text-[var(--color-muted)]">
                  {localSnapshot.localAttempts.slice(0, 3).map((attempt) => (
                    <li key={attempt.id}>
                      {attempt.quizTitle} · {attempt.playerName} ·{" "}
                      {attempt.score}/{attempt.totalQuestions} ·{" "}
                      {formatRelativeDate(attempt.completedAt)}
                    </li>
                  ))}
                  {localSnapshot.localAttempts.length > 3 && (
                    <li>
                      And {localSnapshot.localAttempts.length - 3} more attempts
                    </li>
                  )}
                </ul>
              )}
              {!space.preferences.syncPersonalHistory && (
                <p className="text-xs text-[var(--color-muted)]">
                  Enable personal history sync in Settings before importing.
                </p>
              )}
              <button
                type="button"
                disabled={
                  isImportingAttempts ||
                  !space.preferences.syncPersonalHistory ||
                  !importAttemptsSelected ||
                  localSnapshot.localAttempts.length === 0
                }
                onClick={() => void handleImportPersonalHistory()}
                className="cursor-pointer rounded-lg border border-[var(--color-hairline)] bg-[var(--color-paper)] px-4 py-2 text-xs font-semibold text-[var(--color-ink)] hover:bg-[var(--color-surface-muted)] disabled:cursor-not-allowed disabled:opacity-50"
              >
                {isImportingAttempts
                  ? "Importing history..."
                  : "Import selected personal history"}
              </button>
              {personalHistoryImportResult && (
                <p className="text-xs font-medium text-[var(--color-emerald-ink)]">
                  Imported {personalHistoryImportResult.inserted}; skipped{" "}
                  {personalHistoryImportResult.skipped} duplicates and{" "}
                  {personalHistoryImportResult.invalid} invalid records.
                </p>
              )}
            </div>

            <div className="p-4 text-sm">
              <p className="font-semibold text-[var(--color-ink)]">
                Legacy browser-local quiz drafts (
                {localSnapshot.localQuizzes.length})
              </p>
              <p className="mt-0.5 text-xs text-[var(--color-muted)]">
                Unverified local records cannot auto-claim server quizzes. Use
                the <strong>Claim Legacy</strong> tab with proof of ownership
                for any live quiz.
              </p>
            </div>
          </div>

          {importError && (
            <p
              role="alert"
              className="text-sm font-medium text-[var(--color-crimson-ink)]"
            >
              {importError}
            </p>
          )}
          {importResult && (
            <div className="rounded-lg border border-[var(--color-emerald-ink)]/30 bg-[var(--color-emerald-soft)] p-4 text-xs text-[var(--color-ink)]">
              <p className="font-semibold text-[var(--color-emerald-ink)] tabular-nums">
                Imported: {importResult.imported} · Skipped:{" "}
                {importResult.skipped} · Rejected: {importResult.rejected}
              </p>
              <ul className="mt-2 space-y-1 text-[var(--color-muted)]">
                {importResult.details.map((d) => (
                  <li key={d.dedupKey}>
                    <span className="font-medium text-[var(--color-ink)]">
                      {d.outcome}:
                    </span>{" "}
                    {d.reason}
                  </li>
                ))}
              </ul>
            </div>
          )}

          <button
            type="button"
            disabled={
              isImporting || !localSnapshot.savedName || !importPrefSelected
            }
            onClick={() => void handleImportLocal()}
            className="cursor-pointer rounded-lg bg-[var(--color-cobalt)] px-5 py-2.5 text-sm font-semibold text-[var(--color-on-cobalt)] hover:bg-[var(--color-cobalt-hover)] disabled:cursor-not-allowed disabled:opacity-50"
          >
            {isImporting ? "Importing..." : "Import Selected Preference"}
          </button>
        </section>
      )}

      {authTab === "settings" && (
        <div className="space-y-6">
          <form
            onSubmit={(e) => void handleSavePreferences(e)}
            className="space-y-5 rounded-xl border border-[var(--color-hairline)] bg-[var(--color-surface)] p-6 sm:p-8"
          >
            <div>
              <h2 className="font-display text-xl font-bold text-[var(--color-ink)]">
                Synced preferences
              </h2>
              <p className="mt-1 text-xs text-[var(--color-muted)] tabular-nums">
                Revision {space.revision} · Saved server-side and shared across
                all linked devices.
              </p>
            </div>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div>
                <label
                  htmlFor="pref-creator-name"
                  className="block text-sm font-medium text-[var(--color-ink)]"
                >
                  Saved display name
                </label>
                <input
                  id="pref-creator-name"
                  type="text"
                  maxLength={32}
                  value={prefName}
                  onChange={(e) => setPrefName(e.target.value)}
                  className="mt-1.5 w-full rounded-lg border border-[var(--color-hairline)] bg-[var(--color-paper)] px-3.5 py-2.5 text-sm text-[var(--color-ink)] focus:border-[var(--color-cobalt)] focus:bg-[var(--color-surface)] focus:outline-none"
                />
              </div>
              <div>
                <label
                  htmlFor="pref-locale"
                  className="block text-sm font-medium text-[var(--color-ink)]"
                >
                  Default quiz language
                </label>
                <select
                  id="pref-locale"
                  value={prefLocale}
                  onChange={(e) => setPrefLocale(e.target.value as "en" | "hi")}
                  className="mt-1.5 w-full rounded-lg border border-[var(--color-hairline)] bg-[var(--color-paper)] px-3.5 py-2.5 text-sm text-[var(--color-ink)] focus:border-[var(--color-cobalt)] focus:outline-none"
                >
                  <option value="en">English</option>
                  <option value="hi">Hindi (hi)</option>
                </select>
              </div>
            </div>

            <label className="flex cursor-pointer items-start gap-2.5 text-sm text-[var(--color-ink)]">
              <input
                type="checkbox"
                checked={prefPublic}
                onChange={(e) => setPrefPublic(e.target.checked)}
                className="mt-0.5 h-4 w-4 accent-[var(--color-cobalt)]"
              />
              Default new quizzes to public on Discover
            </label>

            <label className="flex cursor-pointer items-start gap-2.5 text-sm text-[var(--color-ink)]">
              <input
                type="checkbox"
                checked={prefSyncPersonalHistory}
                onChange={(e) => setPrefSyncPersonalHistory(e.target.checked)}
                className="mt-0.5 h-4 w-4 accent-[var(--color-cobalt)]"
              />
              <span>
                <span className="block font-medium">
                  Sync personal attempt history across linked devices
                </span>
                <span className="mt-0.5 block text-xs text-[var(--color-muted)]">
                  Off by default. This applies to every linked device, so enable
                  it only if those browsers are used by you. New attempts sync
                  automatically; existing browser history is uploaded only after
                  you preview and explicitly import it. Turning sync off pauses
                  future transfers but does not delete history already stored in
                  your Creator Space.
                </span>
              </span>
            </label>

            {prefError && (
              <div
                role="alert"
                className="space-y-2 rounded-lg border border-[var(--color-crimson-ink)]/30 bg-[var(--color-crimson-soft)] p-3.5 text-sm text-[var(--color-crimson-ink)]"
              >
                <p className="font-medium">{prefError}</p>
                {prefConflictState && (
                  <button
                    type="button"
                    onClick={() => {
                      onSpaceChanged(prefConflictState);
                      setPrefConflictState(null);
                      setPrefError(null);
                    }}
                    className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-[var(--color-hairline)] bg-[var(--color-surface)] px-3 py-1.5 text-xs font-semibold text-[var(--color-ink)]"
                  >
                    <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                    Reload latest version (rev {prefConflictState.revision})
                  </button>
                )}
              </div>
            )}

            <button
              type="submit"
              disabled={prefBusy}
              className="cursor-pointer rounded-lg bg-[var(--color-cobalt)] px-5 py-2.5 text-sm font-semibold text-[var(--color-on-cobalt)] hover:bg-[var(--color-cobalt-hover)] disabled:opacity-60"
            >
              {prefBusy ? "Saving..." : "Save Preferences"}
            </button>
          </form>

          {googleDriveAvailable ? (
            <>
              <section className="space-y-4 rounded-xl border border-[var(--color-hairline)] bg-[var(--color-surface)] p-6 sm:p-8">
                <div className="flex items-start gap-3">
                  <KeyRound
                    className="mt-0.5 h-5 w-5 shrink-0 text-[var(--color-muted)]"
                    aria-hidden="true"
                  />
                  <div>
                    <h2 className="font-display text-lg font-bold text-[var(--color-ink)]">
                      Recovery key (version {space.recoveryKeyVersion})
                    </h2>
                    <p className="mt-1 text-sm text-[var(--color-muted)]">
                      Rotating generates a new one-time recovery key and
                      immediately invalidates the previous key. Existing linked
                      devices stay signed in.
                    </p>
                  </div>
                </div>

                {!confirmRotateKey ? (
                  <button
                    type="button"
                    onClick={() => setConfirmRotateKey(true)}
                    className="cursor-pointer rounded-lg border border-[var(--color-hairline)] bg-[var(--color-paper)] px-4 py-2 text-xs font-semibold text-[var(--color-ink)] hover:border-[var(--color-hover-border)]"
                  >
                    Rotate Recovery Key
                  </button>
                ) : (
                  <div className="flex flex-wrap items-center gap-3 rounded-lg border border-[var(--color-crimson-ink)]/30 bg-[var(--color-crimson-soft)] p-3.5 text-xs">
                    <span className="font-medium text-[var(--color-crimson-ink)]">
                      Invalidate the old key and issue a new one?
                    </span>
                    <button
                      type="button"
                      disabled={isRotatingKey}
                      onClick={() => void handleRotateKey()}
                      className="cursor-pointer rounded bg-[var(--color-crimson-ink)] px-3 py-1.5 font-semibold text-[var(--color-on-crimson)] disabled:opacity-60"
                    >
                      {isRotatingKey ? "Rotating..." : "Confirm Rotation"}
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmRotateKey(false)}
                      className="cursor-pointer px-2 py-1.5 font-medium text-[var(--color-ink)]"
                    >
                      Cancel
                    </button>
                  </div>
                )}
              </section>

              <section className="space-y-4 rounded-xl border border-[var(--color-hairline)] bg-[var(--color-surface)] p-6 sm:p-8">
                <div className="flex items-start gap-3">
                  <Cloud
                    className="mt-0.5 h-5 w-5 shrink-0 text-[var(--color-muted)]"
                    aria-hidden="true"
                  />
                  <div>
                    <h2 className="font-display text-lg font-bold text-[var(--color-ink)]">
                      Optional Google Drive backup
                    </h2>
                    <p className="mt-1 text-sm text-[var(--color-muted)]">
                      FriendCheck encrypts the backup in this browser before
                      uploading it to your Google Drive. Sync checks production
                      automatically when this page opens; syncing Drive data
                      requires your recovery code and an explicit action.
                    </p>
                    <p className="mt-2 text-xs text-[var(--color-muted)]">
                      Create the first backup here. To update an existing
                      backup, use Sync with Drive so changes from both sides are
                      merged instead of replacing the Drive file.
                    </p>
                    <p className="mt-2 text-xs text-[var(--color-muted)]">
                      Last successful backup on this device:{" "}
                      <span className="font-medium text-[var(--color-ink)]">
                        {lastBackupAt
                          ? new Date(lastBackupAt).toLocaleString()
                          : "No backup recorded yet"}
                      </span>
                    </p>
                  </div>
                </div>

                {!googleDriveConfigured && (
                  <div className="rounded-lg border border-[var(--color-crimson-ink)]/30 bg-[var(--color-crimson-soft)] p-3 text-xs text-[var(--color-crimson-ink)]">
                    Google Drive is not configured for this build yet. The
                    public Google OAuth client ID must be added as
                    VITE_GOOGLE_CLIENT_ID.
                  </div>
                )}

                <button
                  type="button"
                  disabled={
                    !googleDriveConfigured ||
                    backupBusy ||
                    Boolean(pendingBackupUpload)
                  }
                  onClick={() => void handleBackupNow()}
                  className="cursor-pointer rounded-lg bg-[var(--color-cobalt)] px-5 py-2.5 text-sm font-semibold text-[var(--color-on-cobalt)] hover:bg-[var(--color-cobalt-hover)] disabled:cursor-not-allowed disabled:opacity-50"
                >
                  {backupBusy && !restoreProgress?.startsWith("Restoring")
                    ? "Preparing backup..."
                    : "Create first backup"}
                </button>

                <div className="space-y-2 border-t border-[var(--color-hairline)] pt-4">
                  <label
                    htmlFor="backup-recovery-code"
                    className="block text-sm font-semibold text-[var(--color-ink)]"
                  >
                    Backup recovery code (for sync or restore)
                  </label>
                  <input
                    id="backup-recovery-code"
                    type="text"
                    autoComplete="off"
                    spellCheck={false}
                    value={restoreCode}
                    onChange={(event) => setRestoreCode(event.target.value)}
                    placeholder="FCB-XXXXX-XXXXX-XXXXX-XXXXX-XXXXX-XXXXX"
                    className="w-full rounded-lg border border-[var(--color-hairline)] bg-[var(--color-paper)] px-3.5 py-2.5 font-mono text-sm text-[var(--color-ink)] focus:border-[var(--color-cobalt)] focus:outline-none"
                  />
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      disabled={
                        !googleDriveConfigured ||
                        backupBusy ||
                        !restoreCode.trim()
                      }
                      onClick={() => void handleSyncWithDrive()}
                      className="cursor-pointer rounded-lg bg-[var(--color-cobalt)] px-5 py-2.5 text-sm font-semibold text-[var(--color-on-cobalt)] hover:bg-[var(--color-cobalt-hover)] disabled:cursor-not-allowed disabled:opacity-50"
                    >
                      {backupBusy ? "Synchronizing..." : "Sync with Drive"}
                    </button>
                    <button
                      type="button"
                      disabled={
                        !googleDriveConfigured ||
                        backupBusy ||
                        !restoreCode.trim()
                      }
                      onClick={() => void handleRestoreFromDrive()}
                      className="cursor-pointer rounded-lg border border-[var(--color-hairline)] bg-[var(--color-paper)] px-5 py-2.5 text-sm font-semibold text-[var(--color-ink)] hover:border-[var(--color-hover-border)] disabled:cursor-not-allowed disabled:opacity-50"
                    >
                      {backupBusy ? "Restoring..." : "Restore backup"}
                    </button>
                  </div>
                  <p className="text-xs text-[var(--color-muted)]">
                    Production state:{" "}
                    {syncCheckBusy
                      ? "Checking..."
                      : syncCheck?.error
                        ? syncCheck.error
                        : syncCheck
                          ? `checked ${new Date(syncCheck.checkedAt).toLocaleTimeString()} · revision ${syncCheck.revision}`
                          : "Not checked yet"}
                  </p>
                </div>

                {restoreProgress && (
                  <p
                    className="text-xs text-[var(--color-muted)]"
                    aria-live="polite"
                  >
                    {restoreProgress}
                  </p>
                )}

                {backupError && (
                  <p
                    role="alert"
                    className="rounded-lg border border-[var(--color-crimson-ink)]/30 bg-[var(--color-crimson-soft)] p-3 text-sm text-[var(--color-crimson-ink)]"
                  >
                    {backupError}
                  </p>
                )}

                {backupRecoveryCode && (
                  <div className="space-y-3 rounded-lg border border-[var(--color-emerald-ink)]/30 bg-[var(--color-paper)] p-4">
                    <p className="text-sm font-semibold text-[var(--color-ink)]">
                      Save your backup recovery code before uploading
                    </p>
                    <p className="text-xs text-[var(--color-muted)]">
                      The existing Drive backup will not be replaced until you
                      confirm that you saved this code. Keep it separately from
                      Google Drive. If upload fails, this same code remains
                      available for retry.
                    </p>
                    <code className="block break-all rounded-md bg-[var(--color-surface)] p-3 text-center font-mono text-sm font-bold tracking-wide text-[var(--color-ink)]">
                      {backupRecoveryCode}
                    </code>
                    <div className="flex flex-wrap gap-2">
                      <button
                        type="button"
                        onClick={() => void handleCopyBackupRecoveryCode()}
                        className="cursor-pointer rounded-lg border border-[var(--color-hairline)] px-3 py-2 text-xs font-semibold text-[var(--color-ink)]"
                      >
                        Copy recovery code
                      </button>
                      <button
                        type="button"
                        disabled={backupBusy || !pendingBackupUpload}
                        onClick={() => void handleSaveAndUploadBackup()}
                        className="cursor-pointer rounded-lg bg-[var(--color-cobalt)] px-3 py-2 text-xs font-semibold text-[var(--color-on-cobalt)] disabled:cursor-not-allowed disabled:opacity-50"
                      >
                        {backupBusy
                          ? "Uploading..."
                          : backupRecoveryCodeSaved
                            ? "Retry upload"
                            : "I saved this code — upload backup"}
                      </button>
                      <button
                        type="button"
                        disabled={backupBusy}
                        onClick={handleDiscardPendingBackup}
                        className="cursor-pointer rounded-lg border border-[var(--color-hairline)] px-3 py-2 text-xs font-semibold text-[var(--color-ink)] disabled:opacity-50"
                      >
                        Discard pending backup
                      </button>
                    </div>
                  </div>
                )}

                {hasActiveRestore && (
                  <div className="space-y-2 rounded-lg border border-[var(--color-crimson-ink)]/30 bg-[var(--color-crimson-soft)] p-3 text-xs text-[var(--color-crimson-ink)]">
                    <p>
                      An interrupted restore is saved on this device. Choose the
                      same Drive backup and enter the same recovery code to
                      resume it.
                    </p>
                    <button
                      type="button"
                      disabled={backupBusy}
                      onClick={() => void handleCancelBackupRestore()}
                      className="cursor-pointer rounded-lg border border-[var(--color-crimson-ink)]/40 px-3 py-1.5 font-semibold disabled:opacity-50"
                    >
                      Cancel interrupted restore
                    </button>
                  </div>
                )}

                {restorePreferencesConflict && pendingRestoreSnapshot && (
                  <div className="space-y-2 rounded-lg border border-[var(--color-crimson-ink)]/30 bg-[var(--color-crimson-soft)] p-3 text-xs text-[var(--color-crimson-ink)]">
                    <p>
                      Creator Space preferences changed while the restore was
                      running. You can keep the current preferences and finish
                      restoring the backup data.
                    </p>
                    <button
                      type="button"
                      disabled={backupBusy}
                      onClick={() =>
                        void handleFinishRestoreKeepingPreferences()
                      }
                      className="cursor-pointer rounded-lg bg-[var(--color-crimson-ink)] px-3 py-1.5 font-semibold text-[var(--color-on-crimson)] disabled:opacity-50"
                    >
                      Finish and keep current preferences
                    </button>
                  </div>
                )}

                {restoreLinks && restoreLinks.length > 0 && (
                  <div className="space-y-2 rounded-lg border border-[var(--color-hairline)] bg-[var(--color-paper)] p-4">
                    <p className="text-sm font-semibold text-[var(--color-ink)]">
                      New quiz links
                    </p>
                    <p className="text-xs text-[var(--color-muted)]">
                      These quizzes were cloned into this Creator Space. Their
                      old share links still point to the original records.
                    </p>
                    {restoreLinks.map((item) => (
                      <div
                        key={item.url}
                        className="flex flex-wrap items-center justify-between gap-2 text-xs"
                      >
                        <a
                          href={item.url}
                          target="_blank"
                          rel="noreferrer"
                          className="break-all text-[var(--color-cobalt)] underline"
                        >
                          {item.title}
                        </a>
                        <button
                          type="button"
                          onClick={() =>
                            void navigator.clipboard
                              .writeText(item.url)
                              .then(() => onToast("New quiz link copied."))
                          }
                          className="cursor-pointer rounded border border-[var(--color-hairline)] px-2 py-1 font-semibold text-[var(--color-ink)]"
                        >
                          Copy link
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </section>
            </>
          ) : (
            <section
              role="status"
              className="rounded-xl border border-[var(--color-hairline)] bg-[var(--color-surface)] p-6"
            >
              <h2 className="font-display text-lg font-bold text-[var(--color-ink)]">
                Google Drive backup is temporarily paused
              </h2>
              <p className="mt-2 text-sm leading-6 text-[var(--color-muted)]">
                {googleDriveUnavailableReason}
              </p>
            </section>
          )}
        </div>
      )}
    </div>
  );
}
