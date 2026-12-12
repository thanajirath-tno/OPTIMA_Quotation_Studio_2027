"use client";
import BackupRestore from "./backup-restore";
import BackupDownload from "./backup-download";
import { useEffect, useRef, useState } from "react";
import {
  AlertTriangle,
  Check,
  Copy,
  Mail,
  Pencil,
  Search,
  ShieldCheck,
  Trash2,
  User,
  Users,
  X,
} from "lucide-react";
import { onAuthStateChanged, signOut as firebaseSignOut } from "firebase/auth";
import { fetchWithAuth, parseApiBody, readApiJson } from "../lib/api-read";
import { getFirebaseAuthClient } from "../lib/firebase-client";
import {
  deleteUserFromFirestoreClient,
  getFirebaseConsoleRulesUrl,
  listUsersFromFirestoreClient,
  recordSetupTokenToFirestoreClient,
  upsertUserToFirestoreClient,
  type ClientFirestoreAppUser,
} from "../lib/firestore-users-client";

type IdentityConflict = {
  attemptedUid: string;
  detectedAt: string;
  reason: string;
};

type UserEntry = {
  email: string;
  role: "USER" | "ADMIN";
  active: boolean;
  protected?: boolean;
  updatedAt?: string;
  authLinked?: boolean;
  inviteSentAt?: string | null;
  identityConflict?: IdentityConflict | null;
};

type MailProviderInfo = {
  configured: boolean;
  provider: "resend" | "smtp" | "none";
  fromAddress?: string;
};

type InvitePreviewState = {
  email: string;
  setupUrl: string;
  subject: string;
  html: string;
  provider: "resend" | "smtp" | "none";
  error?: string;
};

async function getFirebaseAuthHeaders(
  expectedEmail?: string,
): Promise<Record<string, string>> {
  if (typeof window === "undefined" || window.location.hostname === "qa.invalid") {
    return {};
  }
  try {
    const auth = getFirebaseAuthClient();
    if (!auth.currentUser && typeof auth.authStateReady === "function") {
      await Promise.race([
        auth.authStateReady(),
        new Promise<void>((resolve) => window.setTimeout(resolve, 2000)),
      ]);
    }
    const current = auth.currentUser;
    if (!current) return {};
    const expected = expectedEmail?.trim().toLowerCase() ?? "";
    const fbEmail = current.email?.trim().toLowerCase() ?? "";
    if (expected && fbEmail && fbEmail !== expected) {
      return {};
    }
    const token = await current.getIdToken();
    return token ? { "X-Firebase-Id-Token": token } : {};
  } catch {
    return {};
  }
}

function mergeServerAndClientUsers(
  serverUsers: UserEntry[],
  clientUsers: ClientFirestoreAppUser[],
  serverSynced: boolean,
): UserEntry[] {
  const byEmail = new Map<string, UserEntry>();
  for (const row of serverUsers) {
    byEmail.set(row.email.toLowerCase(), row);
  }
  for (const remote of clientUsers) {
    const key = remote.email.toLowerCase();
    if (!key || key === "bootstrap-admin@example.invalid") continue;
    const existing = byEmail.get(key);
    if (!existing) {
      byEmail.set(key, {
        email: key,
        role: remote.role,
        active: remote.active,
        updatedAt: remote.updatedAt,
        authLinked: Boolean(remote.authProviderUid),
        inviteSentAt: remote.inviteSentAt || null,
        identityConflict: null,
      });
    } else if (existing.protected) {
      byEmail.set(key, {
        ...existing,
        updatedAt: existing.updatedAt || remote.updatedAt,
        authLinked: existing.authLinked || Boolean(remote.authProviderUid),
        inviteSentAt: existing.inviteSentAt || remote.inviteSentAt || null,
      });
    } else {
      const remoteIsNewer =
        !serverSynced ||
        (Boolean(remote.updatedAt) &&
          (!existing.updatedAt || remote.updatedAt >= existing.updatedAt));
      byEmail.set(key, {
        ...existing,
        role: remoteIsNewer ? remote.role : existing.role,
        active: remoteIsNewer ? remote.active : existing.active,
        updatedAt: remoteIsNewer ? remote.updatedAt : existing.updatedAt,
        authLinked: existing.authLinked || Boolean(remote.authProviderUid),
        inviteSentAt:
          (remoteIsNewer ? remote.inviteSentAt : existing.inviteSentAt) ||
          existing.inviteSentAt ||
          remote.inviteSentAt ||
          null,
      });
    }
  }
  const all = Array.from(byEmail.values());
  const protectedRows = all.filter((u) => u.protected);
  const regularRows = all
    .filter((u) => !u.protected)
    .sort((a, b) => a.email.localeCompare(b.email));
  return [...protectedRows, ...regularRows];
}

export default function AccessManager({
  lang,
  email: currentEmail = "",
  isSuperAdmin = true,
  onDirty,
  section = "all",
}: {
  section?: "all" | "users" | "backup";
  lang: "th" | "en";
  email?: string;
  isSuperAdmin?: boolean;
  onDirty?: (dirty: boolean) => void;
}) {
  const th = lang === "th";
  const [users, setUsers] = useState<UserEntry[]>([]);
  const [providerConfigured, setProviderConfigured] = useState<boolean>(true);
  const [mailProvider, setMailProvider] = useState<MailProviderInfo | null>(null);
  const [firestoreSynced, setFirestoreSynced] = useState<boolean>(true);
  const [firestoreError, setFirestoreError] = useState<string>("");
  const [firestoreDetail, setFirestoreDetail] = useState<string>("");
  const [email, setEmail] = useState("");
  const [role, setRole] = useState<UserEntry["role"]>("USER");
  const [sendWelcomeOnAdd, setSendWelcomeOnAdd] = useState(true);
  const [query, setQuery] = useState("");
  const [editing, setEditing] = useState<UserEntry | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [confirmDeleteEmail, setConfirmDeleteEmail] = useState("");
  const [deletingEmail, setDeletingEmail] = useState("");
  const [invitingEmail, setInvitingEmail] = useState("");
  const [invitePreview, setInvitePreview] = useState<InvitePreviewState | null>(null);
  const [copiedLink, setCopiedLink] = useState(false);
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(isSuperAdmin);
  const [status, setStatus] = useState("");
  const [error, setError] = useState("");
  const [loadError, setLoadError] = useState("");
  const generation = useRef(0);
  const mounted = useRef(true);
  const editRole = useRef<HTMLSelectElement | null>(null);
  const remoteMetaRef = useRef<
    Map<string, { authProviderUid: string; legacyUserId: string }>
  >(new Map());
  const original = users.find((u) => u.email === editing?.email);
  const dirty =
    !!email.trim() ||
    (!!editing && (editing.role !== original?.role || editing.active !== original?.active));

  const needsConfirmation =
    !!editing &&
    !!original &&
    (editing.role !== original.role || (original.active && !editing.active));

  useEffect(() => {
    onDirty?.(dirty);
  }, [dirty, onDirty]);

  const editingEmail = editing?.email;
  useEffect(() => {
    if (editingEmail) {
      editRole.current?.focus();
    }
  }, [editingEmail]);

  async function load(showSpinner = true) {
    const id = ++generation.current;
    if (showSpinner) {
      setLoading(true);
      setLoadError("");
    }
    try {
      const fbHeaders = await getFirebaseAuthHeaders(currentEmail);
      const [{ response, data }, clientResult] = await Promise.all([
        readApiJson<{
          users?: UserEntry[];
          providerConfigured?: boolean;
          mailProvider?: MailProviderInfo;
          firestoreSynced?: boolean;
          firestoreError?: string;
          firestoreDetail?: string;
          error?: string;
        }>("/api/users", undefined, Object.keys(fbHeaders).length ? fbHeaders : undefined),
        listUsersFromFirestoreClient(currentEmail),
      ]);
      if (
        !response.ok ||
        !Array.isArray(data.users) ||
        !data.users.every(
          (u) =>
            typeof u.email === "string" &&
            ["USER", "ADMIN"].includes(u.role) &&
            typeof u.active === "boolean",
        )
      ) {
        throw Error(
          data.error || (th ? "โหลดรายชื่อผู้ใช้ไม่สำเร็จ" : "Unable to load users"),
        );
      }
      if (mounted.current && id === generation.current) {
        if (clientResult.ok) {
          const nextMeta = new Map<
            string,
            { authProviderUid: string; legacyUserId: string }
          >();
          for (const remote of clientResult.users) {
            nextMeta.set(remote.email.toLowerCase(), {
              authProviderUid: remote.authProviderUid,
              legacyUserId: remote.legacyUserId,
            });
          }
          remoteMetaRef.current = nextMeta;
        }
        const serverSynced = data.firestoreSynced !== false;
        const merged = clientResult.ok
          ? mergeServerAndClientUsers(data.users, clientResult.users, serverSynced)
          : data.users;
        setUsers(merged);
        if (typeof data.providerConfigured === "boolean") {
          setProviderConfigured(data.providerConfigured);
        }
        if (data.mailProvider) {
          setMailProvider(data.mailProvider);
        }

        const synced = serverSynced || clientResult.ok;
        setFirestoreSynced(synced);
        if (synced) {
          setFirestoreError("");
          setFirestoreDetail("");
          const normalizedCurrent = currentEmail.trim().toLowerCase();
          if (
            clientResult.ok &&
            normalizedCurrent === "thanajirath@optima-training.com" &&
            !clientResult.users.some(
              (u) => u.email === normalizedCurrent && u.role === "ADMIN" && u.active,
            )
          ) {
            const fbUid = getFirebaseAuthClient().currentUser?.uid ?? "";
            void upsertUserToFirestoreClient(
              {
                email: normalizedCurrent,
                role: "ADMIN",
                active: true,
                authProviderUid: fbUid,
                legacyUserId: fbUid,
                inviteSentAt: "",
                updatedAt: new Date().toISOString(),
                updatedByEmail: normalizedCurrent,
              },
              normalizedCurrent,
            );
          }
        } else {
          const isPermissionDenied =
            data.firestoreError === "FIRESTORE_READ_403" ||
            clientResult.code === "permission-denied";
          setFirestoreError(
            isPermissionDenied
              ? "FIRESTORE_READ_403"
              : data.firestoreError || clientResult.code || "FIRESTORE_UNAVAILABLE",
          );
          const clientDetail =
            clientResult.code && clientResult.code !== "not-browser"
              ? `sdk=${clientResult.code}${clientResult.tokenEmail ? ` (${clientResult.tokenEmail})` : ""}`
              : "";
          setFirestoreDetail(
            [data.firestoreDetail, clientDetail].filter(Boolean).join(" · "),
          );
        }
      }
    } catch (e) {
      if (mounted.current && id === generation.current) {
        setLoadError(e instanceof Error ? e.message : "Unable to load users");
      }
    } finally {
      if (mounted.current && id === generation.current) setLoading(false);
    }
  }

  useEffect(() => {
    mounted.current = true;
    if (!isSuperAdmin) {
      return () => {
        mounted.current = false;
      };
    }
    const genRef = generation;
    const timer = window.setTimeout(() => {
      if (mounted.current) {
        void load(false);
      }
    }, 0);
    return () => {
      window.clearTimeout(timer);
      mounted.current = false;
      genRef.current++;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isSuperAdmin]);

  useEffect(() => {
    if (
      !isSuperAdmin ||
      firestoreSynced ||
      typeof window === "undefined" ||
      window.location.hostname === "qa.invalid"
    ) {
      return;
    }
    try {
      const auth = getFirebaseAuthClient();
      const unsubscribe = onAuthStateChanged(auth, (fbUser) => {
        if (fbUser && mounted.current) {
          void load(false);
        }
      });
      return () => unsubscribe();
    } catch {
      return;
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [firestoreSynced, isSuperAdmin]);

  const protectedUser = (u: UserEntry) =>
    !!u.protected || u.email.toLowerCase() === currentEmail.toLowerCase();

  function cancel() {
    const targetEmail = editing?.email;
    setEditing(null);
    setConfirming(false);
    setError("");
    requestAnimationFrame(() => {
      if (mounted.current && targetEmail) {
        Array.from(document.querySelectorAll<HTMLElement>(".access-row"))
          .find((row) => row.getAttribute("aria-label") === targetEmail)
          ?.querySelector<HTMLButtonElement>(".access-edit-button")
          ?.focus();
      }
    });
  }

  async function copySetupLink(url: string) {
    try {
      await navigator.clipboard.writeText(url);
      setCopiedLink(true);
      window.setTimeout(() => {
        if (mounted.current) setCopiedLink(false);
      }, 2400);
    } catch {
      // Fallback: user can select text from the readonly input
    }
  }

  async function save(entry: UserEntry, adding = false) {
    if (busy || loading || loadError) return;
    const normalized = entry.email.trim().toLowerCase();
    if (adding && users.some((u) => u.email.toLowerCase() === normalized)) {
      setError(
        th
          ? "อีเมลนี้มีอยู่แล้ว กรุณาใช้ปุ่มแก้ไขที่รายการผู้ใช้"
          : "This email already exists. Use Edit on its user entry.",
      );
      return;
    }
    setBusy(true);
    setError("");
    setStatus("");
    try {
      const existingRow = users.find((u) => u.email.toLowerCase() === normalized);
      const existingMeta = remoteMetaRef.current.get(normalized);
      const nowIso = new Date().toISOString();
      const isProtectedTarget =
        Boolean(existingRow?.protected) ||
        normalized === currentEmail.trim().toLowerCase() ||
        normalized === "thanajirath@optima-training.com";
      const clientWrite = isProtectedTarget
        ? ({ ok: false, code: "protected-account", message: "Protected account" } as const)
        : await upsertUserToFirestoreClient(
            {
              email: normalized,
              role: entry.role,
              active: entry.active,
              authProviderUid: existingMeta?.authProviderUid ?? "",
              legacyUserId: existingMeta?.legacyUserId ?? "",
              inviteSentAt: existingRow?.inviteSentAt ?? "",
              updatedAt: nowIso,
              updatedByEmail: currentEmail,
            },
            currentEmail,
          );

      const fbHeaders = await getFirebaseAuthHeaders(currentEmail);
      const payload = adding
        ? {
            email: normalized,
            role: entry.role,
            active: entry.active,
            sendInvite: sendWelcomeOnAdd,
            ...(clientWrite.ok ? { clientPersistedToFirestore: true } : {}),
          }
        : {
            email: normalized,
            role: entry.role,
            active: entry.active,
            ...(clientWrite.ok ? { clientPersistedToFirestore: true } : {}),
          };
      const r = await fetchWithAuth("/api/users", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...fbHeaders },
        body: JSON.stringify(payload),
      });
      const data = await parseApiBody<{
        code?: string;
        error?: string;
        inviteSentAt?: string | null;
        persistedToFirestore?: boolean;
        invite?: {
          sent: boolean;
          provider: "resend" | "smtp" | "none";
          inviteSentAt?: string | null;
          setupUrl?: string;
          emailPreview?: { subject: string; html: string; text: string };
          error?: string;
          setupTokenRecord?: {
            tokenHash: string;
            email: string;
            createdByEmail: string;
            createdAt: string;
            expiresAt: string;
            usedAt: string;
          };
        };
      }>(r);
      if (!r.ok) {
        if (
          r.status === 401 &&
          (data.code === "FIRESTORE_AUTH_MISSING" || data.code === "FIRESTORE_WRITE_401")
        ) {
          setFirestoreSynced(false);
          setFirestoreError(data.code);
        }
        throw Error(data.error || "Unable to save access");
      }
      if (clientWrite.ok) {
        setFirestoreSynced(true);
        setFirestoreError("");
        setFirestoreDetail("");
        if (data.invite?.setupTokenRecord) {
          void recordSetupTokenToFirestoreClient(
            data.invite.setupTokenRecord,
            currentEmail,
          );
        }
        if (data.invite?.inviteSentAt) {
          void upsertUserToFirestoreClient(
            {
              email: normalized,
              role: entry.role,
              active: entry.active,
              authProviderUid: existingMeta?.authProviderUid ?? "",
              legacyUserId: existingMeta?.legacyUserId ?? "",
              inviteSentAt: data.invite.inviteSentAt,
              updatedAt: new Date().toISOString(),
              updatedByEmail: currentEmail,
            },
            currentEmail,
          );
        }
      }
      // The successful write is authoritative. A separate list refresh must not report it as a failed save.
      if (!mounted.current) return;
      setUsers((previous) => {
        const prevRow = previous.find((u) => u.email === normalized);
        const updated: UserEntry = {
          ...(prevRow ?? {}),
          email: normalized,
          role: entry.role,
          active: entry.active,
          updatedAt: nowIso,
          inviteSentAt:
            data.invite?.inviteSentAt ?? data.inviteSentAt ?? prevRow?.inviteSentAt ?? null,
        };
        return [...previous.filter((u) => u.email !== normalized), updated].sort((a, b) =>
          a.email.localeCompare(b.email),
        );
      });
      if (adding) {
        setEmail("");
        setRole("USER");
      } else {
        cancel();
      }

      if (adding && data.invite) {
        if (data.invite.sent) {
          setStatus(
            (th
              ? "เพิ่มผู้ใช้และส่งอีเมลต้อนรับพร้อมลิงก์ตั้งรหัสผ่านแล้ว: "
              : "User added and welcome email sent: ") + normalized,
          );
        } else if (data.invite.setupUrl && data.invite.emailPreview) {
          setCopiedLink(false);
          setInvitePreview({
            email: normalized,
            setupUrl: data.invite.setupUrl,
            subject: data.invite.emailPreview.subject,
            html: data.invite.emailPreview.html,
            provider: data.invite.provider,
            error: data.invite.error,
          });
          setStatus(
            (th
              ? "เพิ่มผู้ใช้และสร้างลิงก์ตั้งรหัสผ่านแล้ว: "
              : "User added and password setup link generated: ") + normalized,
          );
        } else {
          setStatus((th ? "บันทึกสิทธิ์แล้ว: " : "Access saved: ") + normalized);
        }
      } else {
        setStatus((th ? "บันทึกสิทธิ์แล้ว: " : "Access saved: ") + normalized);
      }
    } catch (e) {
      if (mounted.current) {
        setError(e instanceof Error ? e.message : "Unable to save access");
      }
    } finally {
      if (mounted.current) setBusy(false);
    }
  }

  async function sendInvite(targetEmail: string) {
    if (busy || loading || loadError || invitingEmail) return;
    setInvitingEmail(targetEmail);
    setError("");
    setStatus("");
    try {
      const fbHeaders = await getFirebaseAuthHeaders(currentEmail);
      const response = await fetchWithAuth("/api/users/invite", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...fbHeaders },
        body: JSON.stringify({ email: targetEmail }),
      });
      const data = (await response.json().catch(() => ({}))) as {
        error?: string;
        inviteSentAt?: string;
        sent?: boolean;
        provider?: "resend" | "smtp" | "none";
        setupUrl?: string;
        emailPreview?: { subject: string; html: string; text: string };
        mode?: "admin_provisioned" | "reset_only";
      };
      if (!response.ok) {
        throw Error(
          data.error ||
            (th
              ? "ส่งลิงก์ตั้งรหัสผ่านไม่สำเร็จ"
              : "Unable to send password setup invite"),
        );
      }
      if (!mounted.current) return;
      setUsers((prev) =>
        prev.map((row) =>
          row.email === targetEmail
            ? { ...row, inviteSentAt: data.inviteSentAt ?? new Date().toISOString() }
            : row,
        ),
      );
      if (data.sent === false && data.setupUrl && data.emailPreview) {
        setCopiedLink(false);
        setInvitePreview({
          email: targetEmail,
          setupUrl: data.setupUrl,
          subject: data.emailPreview.subject,
          html: data.emailPreview.html,
          provider: data.provider ?? "none",
          error: data.error,
        });
        setStatus(
          (th
            ? "สร้างลิงก์ตั้งรหัสผ่านและตัวอย่างอีเมลแล้ว: "
            : "Password setup link ready to share: ") + targetEmail,
        );
      } else {
        setStatus(
          (th ? "ส่งอีเมลต้อนรับพร้อมลิงก์ตั้งรหัสผ่านแล้ว: " : "Password setup invite sent: ") +
            targetEmail,
        );
      }
    } catch (e) {
      if (mounted.current) {
        setError(
          e instanceof Error
            ? e.message
            : th
              ? "ส่งลิงก์ตั้งรหัสผ่านไม่สำเร็จ"
              : "Unable to send invite",
        );
      }
    } finally {
      if (mounted.current) setInvitingEmail("");
    }
  }

  async function deleteUser(targetEmail: string) {
    if (busy || loading || loadError || deletingEmail) return;
    const normalized = targetEmail.trim().toLowerCase();
    const targetRow = users.find((u) => u.email.toLowerCase() === normalized);
    if (
      !targetRow ||
      protectedUser(targetRow) ||
      normalized === "thanajirath@optima-training.com"
    ) {
      return;
    }
    setDeletingEmail(normalized);
    setBusy(true);
    setError("");
    setStatus("");
    try {
      const clientDelete = await deleteUserFromFirestoreClient(normalized, currentEmail);
      const fbHeaders = await getFirebaseAuthHeaders(currentEmail);
      const response = await fetchWithAuth("/api/users", {
        method: "DELETE",
        headers: { "Content-Type": "application/json", ...fbHeaders },
        body: JSON.stringify({
          email: normalized,
          ...(clientDelete.ok ? { clientDeletedFromFirestore: true } : {}),
        }),
      });
      const data = (await response.json().catch(() => ({}))) as {
        error?: string;
        code?: string;
      };
      if (!response.ok) {
        throw Error(
          data.error ||
            (th ? "ไม่สามารถลบผู้ใช้ได้" : "Unable to delete user"),
        );
      }
      if (!mounted.current) return;
      remoteMetaRef.current.delete(normalized);
      setUsers((previous) =>
        previous.filter((u) => u.email.toLowerCase() !== normalized),
      );
      setConfirmDeleteEmail("");
      setStatus(
        (th ? "ลบผู้ใช้และยกเลิกเซสชันทั้งหมดแล้ว: " : "User removed and active sessions revoked: ") +
          normalized,
      );
    } catch (e) {
      if (mounted.current) {
        setError(
          e instanceof Error
            ? e.message
            : th
              ? "ไม่สามารถลบผู้ใช้ได้"
              : "Unable to delete user",
        );
      }
    } finally {
      if (mounted.current) {
        setDeletingEmail("");
        setBusy(false);
      }
    }
  }

  function handleEditSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!editing || busy) return;
    if (needsConfirmation && !confirming) {
      setConfirming(true);
      setError("");
      return;
    }
    void save(editing);
  }

  const visible = users.filter((u) =>
    u.email.toLowerCase().includes(query.trim().toLowerCase()),
  );

  return (
    <section className="access-manager">
      <section
        hidden={section === "backup" || !isSuperAdmin}
        className="panel form-section access-panel"
        aria-busy={loading || busy || !!invitingEmail || !!deletingEmail}
      >
        <div className="section-heading">
          <div className="section-heading-icon">
            <Users />
          </div>
          <div>
            <h2>{th ? "ผู้ใช้และสิทธิ์การใช้งาน" : "Users and access"}</h2>
            <p>
              {th
                ? "เฉพาะ Super Admin เท่านั้นที่เพิ่ม แก้ไข หรือลบผู้ใช้ได้ ผู้ใช้ที่เปิดใช้งานทุกคนมีสิทธิ์ใช้งานเอกสาร ข้อมูลบริษัท ลายเซ็น 50 ทวิ ประวัติ และสำรองข้อมูลเท่าเทียมกัน"
                : "Only the Super Admin can add, edit, or delete users. All active users have equal access to documents, company & signature settings, 50 Tawi, activity logs, and backups."}
            </p>
          </div>
          <span className="access-count">
            {users.length} {th ? "ผู้ใช้" : "users"}
          </span>
        </div>
        <div className="access-roles">
          <p>
            <span className="access-role user">
              <User size={13} aria-hidden="true" />
              <span>USER</span>
            </span>
            <span>
              {th
                ? "ใช้งานทุกฟีเจอร์ในระบบได้ครบ (เอกสาร ลายเซ็น บริษัท ลูกค้า 50 ทวิ ประวัติ สำรองข้อมูล)"
                : "Full workspace access (documents, signature, company, directory, 50 Tawi, activity, backups)"}
            </span>
          </p>
          <p>
            <span className="access-role admin">
              <ShieldCheck size={13} aria-hidden="true" />
              <span>SUPER ADMIN</span>
            </span>
            <span>
              {th
                ? "สิทธิ์เดียวที่สามารถเพิ่ม แก้ไข ส่งคำเชิญ และลบผู้ใช้งานในระบบได้"
                : "Exclusive permission to add, edit, invite, and delete users"}
            </span>
          </p>
        </div>
        <form
          className="access-add"
          onSubmit={(e) => {
            e.preventDefault();
            void save({ email, role, active: true }, true);
          }}
        >
          <label className="field">
            <span>{th ? "อีเมลผู้ใช้ใหม่ (@optima-training.com)" : "New user email"}</span>
            <input
              aria-label={th ? "อีเมลผู้ใช้ใหม่" : "New user email"}
              type="email"
              maxLength={254}
              required
              autoComplete="off"
              placeholder="name@optima-training.com"
              value={email}
              disabled={busy || !!editing}
              onChange={(e) => setEmail(e.target.value)}
            />
          </label>
          <label className="field">
            <span>{th ? "สิทธิ์เริ่มต้น" : "Initial role"}</span>
            <select
              aria-label={th ? "สิทธิ์เริ่มต้น" : "Initial role"}
              value={role}
              disabled={busy || !!editing}
              onChange={(e) => setRole(e.target.value as UserEntry["role"])}
            >
              <option>USER</option>
              <option>ADMIN</option>
            </select>
          </label>
          <button
            className="button primary"
            disabled={busy || loading || !!loadError || !!editing}
          >
            {th ? "เพิ่มผู้ใช้" : "Add user"}
          </button>
          <label className="access-invite-toggle">
            <input
              type="checkbox"
              checked={sendWelcomeOnAdd}
              disabled={busy || !!editing}
              onChange={(e) => setSendWelcomeOnAdd(e.target.checked)}
            />
            <span>
              {th
                ? "ส่งอีเมลต้อนรับพร้อมลิงก์ตั้งรหัสผ่านอัตโนมัติ (ไทย/อังกฤษ)"
                : "Automatically send bilingual welcome email with password setup link"}
              {mailProvider && !mailProvider.configured
                ? th
                  ? " — แสดงตัวอย่างอีเมลและลิงก์ให้คัดลอกเมื่อยังไม่ได้ตั้งค่า SMTP/Resend"
                  : " — opens preview & copy link until SMTP/Resend is configured"
                : ""}
            </span>
          </label>
        </form>
        <div className="access-toolbar">
          <label className="access-search">
            <Search />
            <span className="sr-only">{th ? "ค้นหาผู้ใช้" : "Search users"}</span>
            <input
              type="search"
              placeholder={th ? "ค้นหาด้วยอีเมล" : "Search by email"}
              value={query}
              disabled={!!editing || busy}
              onChange={(e) => setQuery(e.target.value)}
            />
          </label>
          <span>
            {th ? "แสดง" : "Showing"} {visible.length} / {users.length}
          </span>
          <button
            type="button"
            className="button"
            disabled={busy || loading || dirty || !!editing}
            onClick={() => void load()}
          >
            {th ? "โหลดรายชื่อใหม่" : "Refresh users"}
          </button>
        </div>
        {loading && <p role="status">{th ? "กำลังโหลดผู้ใช้…" : "Loading users…"}</p>}
        {loadError && (
          <p className="access-error" role="alert">
            {loadError}{" "}
            <button
              className="button"
              disabled={busy || loading || !!editing}
              onClick={() => void load()}
            >
              {th ? "ลองใหม่" : "Retry"}
            </button>
          </p>
        )}
        {!loading && !loadError && !firestoreSynced && (
          <div className="access-error" role="alert">
            <span>
              {firestoreError === "FIRESTORE_READ_403"
                ? th
                  ? `บัญชีนี้ยังไม่ได้รับสิทธิ์อ่านรายชื่อผู้ใช้จาก Cloud Firestore (403${firestoreDetail ? `: ${firestoreDetail}` : ""}) กรุณาลองกดลองใหม่หรือออกจากระบบแล้วเข้าสู่ระบบใหม่`
                  : `Cloud Firestore denied user directory access (403${firestoreDetail ? `: ${firestoreDetail}` : ""}). Please retry or sign out and sign in again.`
                : firestoreError && firestoreError !== "FIRESTORE_AUTH_MISSING" && firestoreError !== "FIRESTORE_READ_401"
                  ? th
                    ? `ไม่สามารถเชื่อมต่อ Cloud Firestore ได้ชั่วคราว (${firestoreError}${firestoreDetail ? `: ${firestoreDetail}` : ""}) กรุณากดลองใหม่`
                    : `Unable to reach Cloud Firestore (${firestoreError}${firestoreDetail ? `: ${firestoreDetail}` : ""}). Please try again.`
                  : th
                    ? "เซสชันเดิมยังไม่ได้เชื่อมต่อกับ Cloud Firestore — กดปุ่มด้านข้างเพื่อออกจากระบบและเข้าสู่ระบบใหม่ 1 ครั้ง แล้วจะบันทึกรายชื่อผู้ใช้แบบถาวรได้ทันที"
                    : "This session is not connected to Cloud Firestore yet — click Reconnect to sign in once and load/save users permanently."}
            </span>{" "}
            <button
              type="button"
              className="button primary"
              onClick={() => {
                void Promise.allSettled([
                  fetch("/api/auth/logout", {
                    method: "POST",
                    credentials: "same-origin",
                    cache: "no-store",
                  }).catch(() => {}),
                  Promise.race([
                    firebaseSignOut(getFirebaseAuthClient()).catch(() => {}),
                    new Promise((resolve) => window.setTimeout(resolve, 1500)),
                  ]),
                ]).finally(() => {
                  window.location.replace("/signout-with-chatgpt?return_to=%2F");
                });
              }}
            >
              {th ? "ออกจากระบบและเชื่อมต่อใหม่" : "Sign out & reconnect"}
            </button>{" "}
            <button
              type="button"
              className="button"
              disabled={busy || loading || !!editing}
              onClick={() => void load()}
            >
              {th ? "ลองใหม่" : "Retry"}
            </button>
            {firestoreError === "FIRESTORE_READ_403" && getFirebaseConsoleRulesUrl() && (
              <>
                {" "}
                <a
                  className="button"
                  href={getFirebaseConsoleRulesUrl()}
                  target="_blank"
                  rel="noreferrer"
                >
                  {th ? "ตรวจสอบ Rules ใน Firebase Console" : "Open Firestore Rules"}
                </a>
              </>
            )}
          </div>
        )}
        {error && (
          <p className="access-error" role="alert">
            {error}
          </p>
        )}
        {status && (
          <p className="access-success" role="status">
            {status}
          </p>
        )}
        <div className="access-list">
          {visible.map((u) => (
            <article
              className={`access-row ${editing?.email === u.email ? "is-editing" : ""}`}
              key={u.email}
              aria-label={u.email}
            >
              <div className="access-identity">
                <span className="access-avatar" aria-hidden="true">
                  {u.email[0].toUpperCase()}
                </span>
                <div>
                  <strong>{u.email}</strong>
                  {protectedUser(u) && (
                    <small>
                      {u.protected
                        ? th
                          ? "ผู้ดูแลระบบหลัก — ไม่สามารถแก้ไขได้"
                          : "Protected administrator"
                        : th
                          ? "บัญชีของคุณ — คงสิทธิ์ผู้ดูแลระบบ"
                          : "Your account — administrator access retained"}
                    </small>
                  )}
                  {u.identityConflict && (
                    <small className="access-conflict" role="alert">
                      <AlertTriangle size={13} aria-hidden="true" />{" "}
                      {th
                        ? `พบความขัดแย้งบัญชี (${u.identityConflict.reason}) — กรุณาตรวจสอบก่อนเปิดใช้งาน`
                        : `Identity conflict flagged (${u.identityConflict.reason}) — review required`}
                    </small>
                  )}
                  {u.inviteSentAt && !u.authLinked && (
                    <small>
                      {th ? "ส่งคำเชิญแล้ว: " : "Invite sent: "}
                      {u.inviteSentAt.slice(0, 10)}
                    </small>
                  )}
                </div>
              </div>
              {editing?.email === u.email ? (
                <form className="access-edit" onSubmit={handleEditSubmit}>
                  <label className="field">
                    <span>{th ? "สิทธิ์" : "Role"}</span>
                    <select
                      ref={editRole}
                      aria-label={th ? "แก้ไขสิทธิ์" : "Edit role"}
                      value={editing.role}
                      disabled={busy}
                      onChange={(e) => {
                        setEditing({
                          ...editing,
                          role: e.target.value as UserEntry["role"],
                        });
                        setConfirming(false);
                      }}
                    >
                      <option>USER</option>
                      <option>ADMIN</option>
                    </select>
                  </label>
                  <label className="field">
                    <span>{th ? "สถานะ" : "Status"}</span>
                    <select
                      aria-label={th ? "แก้ไขสถานะ" : "Edit status"}
                      value={String(editing.active)}
                      disabled={busy}
                      onChange={(e) => {
                        setEditing({
                          ...editing,
                          active: e.target.value === "true",
                        });
                        setConfirming(false);
                      }}
                    >
                      <option value="true">{th ? "เปิดใช้งาน" : "Active"}</option>
                      <option value="false">{th ? "ปิดใช้งาน" : "Disabled"}</option>
                    </select>
                  </label>
                  {confirming && needsConfirmation && (
                    <div className="access-confirm" role="alert">
                      <span>
                        {th
                          ? `ยืนยันการเปลี่ยนแปลงสำหรับ ${editing.email}: สิทธิ์ ${editing.role} · สถานะ ${editing.active ? "เปิดใช้งาน" : "ปิดใช้งาน (ยกเลิกเซสชันเดิมทันที)"}`
                          : `Confirm change for ${editing.email}: role ${editing.role} · status ${editing.active ? "Active" : "Disabled (revokes active sessions immediately)"}`}
                      </span>
                    </div>
                  )}
                  <div className="access-edit-actions">
                    <button
                      type="button"
                      className="button"
                      disabled={busy}
                      onClick={cancel}
                    >
                      {th ? "ยกเลิก" : "Cancel"}
                    </button>
                    <button
                      className="button primary"
                      disabled={busy || !dirty}
                    >
                      {busy
                        ? th
                          ? "กำลังบันทึก…"
                          : "Saving…"
                        : confirming && needsConfirmation
                          ? th
                            ? "ยืนยันการบันทึก"
                            : "Confirm save"
                          : th
                            ? "บันทึกสิทธิ์"
                            : "Save access"}
                    </button>
                  </div>
                </form>
              ) : (
                <>
                  <span
                    className={`access-role ${u.role.toLowerCase()}`}
                    title={
                      u.role === "ADMIN"
                        ? th
                          ? "ผู้ดูแลระบบ (ADMIN)"
                          : "Administrator (ADMIN)"
                        : th
                          ? "ผู้ใช้งานทั่วไป (USER)"
                          : "Standard user (USER)"
                    }
                  >
                    {u.role === "ADMIN" ? (
                      <ShieldCheck size={13} aria-hidden="true" />
                    ) : (
                      <User size={13} aria-hidden="true" />
                    )}
                    <span>{u.role}</span>
                  </span>
                  <span
                    className={`access-state ${u.active ? "enabled" : "disabled"}`}
                  >
                    {u.active
                      ? th
                        ? "เปิดใช้งาน"
                        : "Active"
                      : th
                        ? "ปิดใช้งาน"
                        : "Disabled"}
                  </span>
                  <div className="access-row-actions">
                    {u.active && (
                      <button
                        type="button"
                        className="button access-invite-button"
                        disabled={
                          busy ||
                          loading ||
                          !!loadError ||
                          !!editing ||
                          !!invitingEmail ||
                          !providerConfigured
                        }
                        title={
                          providerConfigured
                            ? th
                              ? "ส่งอีเมลต้อนรับพร้อมลิงก์ตั้งรหัสผ่าน"
                              : "Send welcome email with password setup link"
                            : th
                              ? "ยังไม่ได้ตั้งค่าผู้ให้บริการยืนยันตัวตน"
                              : "Identity provider not configured yet"
                        }
                        aria-label={(th ? "ส่งคำเชิญ " : "Send invite ") + u.email}
                        onClick={() => void sendInvite(u.email)}
                      >
                        <Mail size={14} />
                        <span>
                          {invitingEmail === u.email
                            ? th
                              ? "กำลังส่ง…"
                              : "Sending…"
                            : th
                              ? "ส่งคำเชิญ"
                              : "Invite"}
                        </span>
                      </button>
                    )}
                    <button
                      className="button access-edit-button"
                      disabled={
                        busy ||
                        loading ||
                        !!loadError ||
                        !!editing ||
                        !!email.trim() ||
                        protectedUser(u)
                      }
                      onClick={() => {
                        setConfirmDeleteEmail("");
                        setEditing({ ...u });
                        setConfirming(false);
                        setStatus("");
                        setError("");
                      }}
                      aria-label={(th ? "แก้ไข " : "Edit ") + u.email}
                    >
                      <Pencil />
                      <span>{th ? "แก้ไข" : "Edit"}</span>
                    </button>
                    {!protectedUser(u) && (
                      <button
                        type="button"
                        className="button danger access-delete-button"
                        disabled={
                          busy ||
                          loading ||
                          !!loadError ||
                          !!editing ||
                          !!email.trim() ||
                          !!deletingEmail
                        }
                        onClick={() => {
                          setConfirmDeleteEmail(
                            confirmDeleteEmail === u.email ? "" : u.email,
                          );
                          setStatus("");
                          setError("");
                        }}
                        aria-label={(th ? "ลบ " : "Delete ") + u.email}
                      >
                        <Trash2 size={14} />
                        <span>{th ? "ลบ" : "Delete"}</span>
                      </button>
                    )}
                  </div>
                  {confirmDeleteEmail === u.email && (
                    <div className="access-confirm" role="alert">
                      <span>
                        {th
                          ? `ยืนยันลบผู้ใช้ ${u.email} ออกจากระบบอย่างถาวรหรือไม่? เซสชันที่ใช้งานอยู่จะถูกยกเลิกทันที`
                          : `Permanently delete ${u.email}? Any active sessions for this user will be revoked immediately.`}
                      </span>{" "}
                      <button
                        type="button"
                        className="button"
                        disabled={busy || !!deletingEmail}
                        onClick={() => setConfirmDeleteEmail("")}
                      >
                        {th ? "ยกเลิก" : "Cancel"}
                      </button>{" "}
                      <button
                        type="button"
                        className="button danger"
                        disabled={busy || !!deletingEmail}
                        onClick={() => void deleteUser(u.email)}
                      >
                        {deletingEmail === u.email
                          ? th
                            ? "กำลังลบ…"
                            : "Deleting…"
                          : th
                            ? "ยืนยันลบผู้ใช้"
                            : "Confirm delete"}
                      </button>
                    </div>
                  )}
                </>
              )}
            </article>
          ))}
        </div>
        {!loading && !loadError && !visible.length && (
          <p className="access-empty">
            {query
              ? th
                ? "ไม่พบอีเมลที่ค้นหา"
                : "No users match this email."
              : th
                ? "ยังไม่มีผู้ใช้"
                : "No users yet."}
          </p>
        )}
      </section>

      {invitePreview && (
        <div
          className="access-invite-backdrop"
          role="dialog"
          aria-modal="true"
          aria-labelledby="access-invite-modal-title"
          onClick={(event) => {
            if (event.target === event.currentTarget) setInvitePreview(null);
          }}
        >
          <div className="access-invite-modal">
            <div className="access-invite-modal-head">
              <div>
                <h3 id="access-invite-modal-title">
                  {th
                    ? "ลิงก์ตั้งรหัสผ่านและตัวอย่างอีเมลต้อนรับ"
                    : "Password setup link & welcome email preview"}
                </h3>
                <p>
                  {th
                    ? `สำหรับ ${invitePreview.email} — ลิงก์แบบใช้ครั้งเดียว มีอายุ 24 ชั่วโมง`
                    : `For ${invitePreview.email} — one-time setup link valid for 24 hours`}
                </p>
              </div>
              <button
                type="button"
                className="button small"
                aria-label={th ? "ปิดหน้าต่าง" : "Close preview"}
                onClick={() => setInvitePreview(null)}
              >
                <X size={16} />
              </button>
            </div>
            <p className="access-invite-notice">
              {invitePreview.provider === "none"
                ? th
                  ? "ยังไม่ได้ตั้งค่าการส่งอีเมลอัตโนมัติ (RESEND_API_KEY หรือ SMTP_HOST) คุณสามารถคัดลอกลิงก์ด้านล่างส่งให้พนักงานได้ทันที หรือเพิ่มค่า env บนเซิร์ฟเวอร์เพื่อให้ระบบส่งอีเมลฉบับนี้อัตโนมัติ"
                  : "Automatic email delivery is not configured yet (set RESEND_API_KEY or SMTP_HOST on the server). You can copy the one-time setup link below to share right now."
                : th
                  ? `ส่งอีเมลผ่าน ${invitePreview.provider.toUpperCase()} ไม่สำเร็จ (${invitePreview.error || "ตรวจสอบการตั้งค่า"}) กรุณาคัดลอกลิงก์ด้านล่างให้พนักงานแทนชั่วคราว`
                  : `Email delivery via ${invitePreview.provider.toUpperCase()} failed (${invitePreview.error || "check provider settings"}). You can copy the setup link below directly.`}
            </p>
            <div className="access-invite-link-row">
              <input
                type="text"
                readOnly
                value={invitePreview.setupUrl}
                aria-label={th ? "ลิงก์ตั้งรหัสผ่าน" : "Password setup link"}
                onFocus={(e) => e.currentTarget.select()}
              />
              <button
                type="button"
                className="button primary"
                onClick={() => void copySetupLink(invitePreview.setupUrl)}
              >
                {copiedLink ? <Check size={15} /> : <Copy size={15} />}
                <span>
                  {copiedLink
                    ? th
                      ? "คัดลอกแล้ว"
                      : "Copied"
                    : th
                      ? "คัดลอกลิงก์"
                      : "Copy link"}
                </span>
              </button>
            </div>
            <div className="access-invite-preview-meta">
              <strong>{th ? "หัวข้ออีเมล:" : "Subject:"}</strong>{" "}
              <span>{invitePreview.subject}</span>
            </div>
            <iframe
              className="access-invite-preview-frame"
              title={
                th
                  ? "ตัวอย่างอีเมลต้อนรับ OPTIMA Quotation Studio"
                  : "OPTIMA Quotation Studio welcome email preview"
              }
              sandbox=""
              srcDoc={invitePreview.html}
            />
          </div>
        </div>
      )}

      <section hidden={section === "users"} id="settings-4" className="panel form-section">
        <h2>{th ? "สำรองและกู้คืนข้อมูล" : "Backup and restore"}</h2>
        <BackupDownload lang={lang} />
        <p>
          {th
            ? "รวมเอกสาร ประวัติการแก้ไข กิจกรรม ลายเซ็น สิทธิ์ผู้ใช้ และเลขลำดับเดิม รองรับ ZIP 32 MB ข้อมูลหลังคลาย 48 MB ข้อมูลตาราง 8 MB และรวม 1,000 รายการต่อไฟล์ หากมากกว่านี้ ระบบแบ่งเป็นหลายไฟล์จาก snapshot เดียวกัน"
            : "Includes documents, revisions, activity logs, signatures, user access and legacy sequences. Single-part limits (larger datasets automatically use a snapshot bundle): 32 MB ZIP, 48 MB expanded, 8 MB table data and 1,000 total records. Oversized exports stop before download; history is never deleted."}
        </p>
        <a
          href="/docs/OPERATIONS_AND_RECOVERY.md"
          target="_blank"
          rel="noreferrer"
        >
          {th ? "คู่มือปฏิบัติงานและกู้คืนระบบ" : "Operations and recovery guide"}
        </a>
        <BackupRestore lang={lang} onComplete={isSuperAdmin ? load : async () => {}} />
      </section>
    </section>
  );
}
