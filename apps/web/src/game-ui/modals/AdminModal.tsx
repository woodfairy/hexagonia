import { useCallback, useEffect, useState, type FormEvent, type JSX } from "react";
import {
  USERNAME_MAX_LENGTH,
  USERNAME_MIN_LENGTH,
  type AdminMatchSummary,
  type AdminUserRecord,
  type ErrorDescriptor,
  type RoomDetails,
  type UserRole
} from "@hexagonia/shared";
import {
  ApiError,
  closeAdminRoom,
  createAdminUser,
  deleteAdminMatch,
  deleteAdminUser,
  getAdminMatches,
  getAdminRooms,
  getAdminUsers,
  updateAdminUser
} from "../../api";
import {
  CheckIcon,
  CloseIcon,
  RefreshIcon,
  ShieldIcon,
  UsersIcon,
  WarningIcon
} from "../../art/PieceIcons";
import { playSfx } from "../../audio/soundEngine";
import { useI18n } from "../../i18n";
import { sessionStore } from "../../state/sessionStore";
import { useStore } from "../../state/store";
import "../styles/screens.css";

export interface AdminModalProps {
  onClose: () => void;
}

type AdminTab = "users" | "rooms" | "matches";

function toErrorDescriptor(error: unknown): ErrorDescriptor {
  if (error instanceof ApiError) {
    return error.errorParams
      ? { errorCode: error.errorCode, errorParams: error.errorParams }
      : { errorCode: error.errorCode };
  }
  return { errorCode: "generic.unknown" };
}

function formatTimestamp(iso: string, locale: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) {
    return iso;
  }
  return date.toLocaleString(locale === "de" ? "de-DE" : "en-US", {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit"
  });
}

export function AdminModal({ onClose }: AdminModalProps): JSX.Element {
  const { locale, t, formatError } = useI18n();
  const currentUser = useStore(sessionStore, (state) => state.user);

  const [tab, setTab] = useState<AdminTab>("users");
  const [users, setUsers] = useState<AdminUserRecord[]>([]);
  const [rooms, setRooms] = useState<RoomDetails[]>([]);
  const [matches, setMatches] = useState<AdminMatchSummary[]>([]);
  const [loading, setLoading] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<ErrorDescriptor | null>(null);

  // Create user form state
  const [newUsername, setNewUsername] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [newRole, setNewRole] = useState<UserRole>("user");
  const [creating, setCreating] = useState(false);

  // Inline edit user state
  const [editingUserId, setEditingUserId] = useState<string | null>(null);
  const [editUsername, setEditUsername] = useState("");
  const [editPassword, setEditPassword] = useState("");
  const [editRole, setEditRole] = useState<UserRole>("user");

  // Inline delete confirmation state
  const [confirmDeleteUserId, setConfirmDeleteUserId] = useState<string | null>(null);

  const loadAll = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [nextUsers, nextRooms, nextMatches] = await Promise.all([
        getAdminUsers(),
        getAdminRooms(),
        getAdminMatches()
      ]);
      setUsers(nextUsers);
      setRooms(nextRooms);
      setMatches(nextMatches);
    } catch (err) {
      setError(toErrorDescriptor(err));
      playSfx("error");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key === "Escape") {
        onClose();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onClose]);

  const handleCreateUser = async (event: FormEvent<HTMLFormElement>): Promise<void> => {
    event.preventDefault();
    if (creating) {
      return;
    }
    setCreating(true);
    setError(null);
    try {
      playSfx("ui_click");
      const created = await createAdminUser({
        username: newUsername.trim(),
        password: newPassword,
        role: newRole
      });
      setUsers((prev) => [created, ...prev]);
      setNewUsername("");
      setNewPassword("");
      setNewRole("user");
    } catch (err) {
      setError(toErrorDescriptor(err));
      playSfx("error");
    } finally {
      setCreating(false);
    }
  };

  const beginEditUser = (record: AdminUserRecord): void => {
    playSfx("ui_click");
    setConfirmDeleteUserId(null);
    setEditingUserId(record.id);
    setEditUsername(record.username);
    setEditPassword("");
    setEditRole(record.role);
  };

  const handleSaveEditUser = async (record: AdminUserRecord): Promise<void> => {
    const trimmedName = editUsername.trim();
    const payload: { username?: string; password?: string; role?: UserRole } = {
      ...(trimmedName !== record.username && trimmedName.length > 0 ? { username: trimmedName } : {}),
      ...(editPassword.length > 0 ? { password: editPassword } : {}),
      ...(editRole !== record.role ? { role: editRole } : {})
    };
    if (Object.keys(payload).length === 0) {
      setEditingUserId(null);
      return;
    }
    setBusyId(record.id);
    setError(null);
    try {
      playSfx("ui_click");
      const updated = await updateAdminUser(record.id, payload);
      setUsers((prev) =>
        prev.map((entry) =>
          entry.id === record.id
            ? { ...entry, username: updated.username, role: updated.role, locale: updated.locale }
            : entry
        )
      );
      setEditingUserId(null);
      setEditPassword("");
    } catch (err) {
      setError(toErrorDescriptor(err));
      playSfx("error");
    } finally {
      setBusyId(null);
    }
  };

  const handleDeleteUser = async (userId: string): Promise<void> => {
    setBusyId(userId);
    setError(null);
    try {
      playSfx("ui_click");
      await deleteAdminUser(userId);
      setUsers((prev) => prev.filter((entry) => entry.id !== userId));
      setConfirmDeleteUserId(null);
    } catch (err) {
      setError(toErrorDescriptor(err));
      playSfx("error");
    } finally {
      setBusyId(null);
    }
  };

  const handleCloseRoom = async (roomId: string): Promise<void> => {
    setBusyId(roomId);
    setError(null);
    try {
      playSfx("ui_click");
      const updated = await closeAdminRoom(roomId);
      setRooms((prev) => prev.map((entry) => (entry.id === roomId ? updated : entry)));
    } catch (err) {
      setError(toErrorDescriptor(err));
      playSfx("error");
    } finally {
      setBusyId(null);
    }
  };

  const handleDeleteMatch = async (matchId: string): Promise<void> => {
    setBusyId(matchId);
    setError(null);
    try {
      playSfx("ui_click");
      const updatedRoom = await deleteAdminMatch(matchId);
      setMatches((prev) => prev.filter((entry) => entry.id !== matchId));
      setRooms((prev) =>
        prev.map((entry) => (entry.id === updatedRoom.id ? updatedRoom : entry))
      );
    } catch (err) {
      setError(toErrorDescriptor(err));
      playSfx("error");
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div
      className="hex-modal-backdrop"
      role="presentation"
      onClick={(event) => {
        if (event.target === event.currentTarget) {
          playSfx("ui_click");
          onClose();
        }
      }}
    >
      <section
        className="hex-wood-panel hex-modal-dialog is-wide"
        role="dialog"
        aria-modal="true"
        aria-label={t("admin.title")}
      >
        <header className="hex-modal-header">
          <div className="hex-modal-title-group">
            <span className="hex-brand-crest-icon" aria-hidden="true">
              <ShieldIcon size={18} />
            </span>
            <div>
              <h2 className="hex-modal-title">{t("admin.title")}</h2>
              <p className="hex-modal-subtitle">{t("admin.subtitle")}</p>
            </div>
          </div>

          <div className="hex-top-bar-group">
            <button
              type="button"
              className="hex-icon-btn"
              onClick={() => {
                playSfx("ui_click");
                void loadAll();
              }}
              disabled={loading}
              aria-label={t("common.retry")}
              title={t("common.retry")}
            >
              <RefreshIcon size={16} />
            </button>

            <button
              type="button"
              className="hex-icon-btn"
              onClick={() => {
                playSfx("ui_click");
                onClose();
              }}
              aria-label={t("common.close")}
              title={t("common.close")}
            >
              <CloseIcon size={17} />
            </button>
          </div>
        </header>

        <nav className="hex-modal-tabs" role="tablist" aria-label={t("admin.title")}>
          <button
            type="button"
            role="tab"
            aria-selected={tab === "users"}
            className={`hex-tab-btn${tab === "users" ? " is-active" : ""}`}
            onClick={() => {
              playSfx("ui_click");
              setTab("users");
            }}
          >
            <UsersIcon size={15} />
            <span>
              {t("admin.tabs.users")} (<span className="hex-num">{users.length}</span>)
            </span>
          </button>

          <button
            type="button"
            role="tab"
            aria-selected={tab === "rooms"}
            className={`hex-tab-btn${tab === "rooms" ? " is-active" : ""}`}
            onClick={() => {
              playSfx("ui_click");
              setTab("rooms");
            }}
          >
            <span>
              {t("admin.tabs.rooms")} (<span className="hex-num">{rooms.length}</span>)
            </span>
          </button>

          <button
            type="button"
            role="tab"
            aria-selected={tab === "matches"}
            className={`hex-tab-btn${tab === "matches" ? " is-active" : ""}`}
            onClick={() => {
              playSfx("ui_click");
              setTab("matches");
            }}
          >
            <span>
              {t("admin.tabs.matches")} (<span className="hex-num">{matches.length}</span>)
            </span>
          </button>
        </nav>

        <div className="hex-modal-body">
          {error ? (
            <div className="hex-error-banner" role="alert">
              <WarningIcon size={16} />
              <span>{formatError(error)}</span>
              <button
                type="button"
                className="hex-error-banner-dismiss"
                aria-label={t("common.close")}
                onClick={() => setError(null)}
              >
                <CloseIcon size={14} />
              </button>
            </div>
          ) : null}

          {/* Users Tab */}
          {tab === "users" ? (
            <>
              <form className="hex-parchment-panel hex-admin-form" onSubmit={handleCreateUser}>
                <label className="hex-field">
                  <span className="hex-field-label">{t("auth.username")}</span>
                  <input
                    type="text"
                    className="hex-input"
                    value={newUsername}
                    onChange={(event) => setNewUsername(event.target.value)}
                    placeholder={t("auth.usernamePlaceholder")}
                    minLength={USERNAME_MIN_LENGTH}
                    maxLength={USERNAME_MAX_LENGTH}
                    required
                    disabled={creating}
                  />
                </label>

                <label className="hex-field">
                  <span className="hex-field-label">{t("auth.password")}</span>
                  <input
                    type="password"
                    className="hex-input"
                    value={newPassword}
                    onChange={(event) => setNewPassword(event.target.value)}
                    placeholder={t("auth.passwordPlaceholder")}
                    minLength={8}
                    maxLength={128}
                    required
                    disabled={creating}
                  />
                </label>

                <label className="hex-field">
                  <span className="hex-field-label">{t("admin.status")}</span>
                  <select
                    className="hex-input"
                    value={newRole}
                    onChange={(event) => setNewRole(event.target.value as UserRole)}
                    disabled={creating}
                  >
                    <option value="user">{t("admin.roleUser")}</option>
                    <option value="admin">{t("admin.roleAdmin")}</option>
                  </select>
                </label>

                <button
                  type="submit"
                  className="hex-btn-brass"
                  style={{ minHeight: 40, fontSize: 13.5 }}
                  disabled={
                    creating ||
                    newUsername.trim().length < USERNAME_MIN_LENGTH ||
                    newPassword.length < 8
                  }
                >
                  {t("admin.createUser")}
                </button>
              </form>

              {loading && users.length === 0 ? (
                <div className="hex-parchment-panel hex-admin-empty">{t("common.loading")}</div>
              ) : users.length === 0 ? (
                <div className="hex-parchment-panel hex-admin-empty">{t("admin.noUsers")}</div>
              ) : (
                <div className="hex-admin-list">
                  {users.map((record) => {
                    const isSelf = currentUser?.id === record.id;
                    const isEditing = editingUserId === record.id;
                    const isConfirmingDelete = confirmDeleteUserId === record.id;
                    const isRowBusy = busyId === record.id;

                    return (
                      <div key={record.id} className="hex-parchment-panel hex-admin-row">
                        <div className="hex-admin-row-info">
                          <div className="hex-admin-row-title">
                            <span>{record.username}</span>
                            <span className="hex-pill hex-pill-parchment">
                              {record.role === "admin"
                                ? t("admin.roleAdmin")
                                : t("admin.roleUser")}
                            </span>
                            {isSelf ? (
                              <span className="hex-pill hex-pill-parchment">{t("common.you")}</span>
                            ) : null}
                          </div>
                          <div className="hex-admin-row-meta">
                            <span>
                              {t("admin.createdAt")}: {formatTimestamp(record.createdAt, locale)}
                            </span>
                            <span className="hex-mono">{record.locale.toUpperCase()}</span>
                          </div>
                        </div>

                        <div className="hex-admin-row-actions">
                          {isConfirmingDelete ? (
                            <>
                              <span style={{ fontSize: 12, fontWeight: 700, color: "var(--status-danger-ink)" }}>
                                {t("admin.confirmDeleteUser", { username: record.username })}
                              </span>
                              <button
                                type="button"
                                className="hex-btn-danger-light"
                                onClick={() => void handleDeleteUser(record.id)}
                                disabled={isRowBusy}
                              >
                                <CheckIcon size={14} />
                                <span>{t("common.confirm")}</span>
                              </button>
                              <button
                                type="button"
                                className="hex-btn-parchment"
                                style={{ minHeight: 32, padding: "4px 10px" }}
                                onClick={() => setConfirmDeleteUserId(null)}
                                disabled={isRowBusy}
                              >
                                {t("common.cancel")}
                              </button>
                            </>
                          ) : (
                            <>
                              <button
                                type="button"
                                className="hex-btn-parchment"
                                style={{ minHeight: 32, padding: "4px 11px", fontSize: 12.5 }}
                                onClick={() =>
                                  isEditing ? setEditingUserId(null) : beginEditUser(record)
                                }
                                disabled={isRowBusy}
                              >
                                {isEditing ? t("common.cancel") : t("admin.editUser")}
                              </button>

                              <button
                                type="button"
                                className="hex-btn-danger-light"
                                onClick={() => {
                                  playSfx("ui_click");
                                  setEditingUserId(null);
                                  setConfirmDeleteUserId(record.id);
                                }}
                                disabled={isSelf || isRowBusy}
                              >
                                {t("admin.deleteUser")}
                              </button>
                            </>
                          )}
                        </div>

                        {isEditing ? (
                          <div className="hex-admin-edit-grid">
                            <input
                              type="text"
                              className="hex-input"
                              value={editUsername}
                              onChange={(event) => setEditUsername(event.target.value)}
                              placeholder={t("auth.username")}
                              minLength={USERNAME_MIN_LENGTH}
                              maxLength={USERNAME_MAX_LENGTH}
                              disabled={isRowBusy}
                            />
                            <input
                              type="password"
                              className="hex-input"
                              value={editPassword}
                              onChange={(event) => setEditPassword(event.target.value)}
                              placeholder={`${t("auth.password")} (${t("common.optional")})`}
                              disabled={isRowBusy}
                            />
                            <select
                              className="hex-input"
                              value={editRole}
                              onChange={(event) => setEditRole(event.target.value as UserRole)}
                              disabled={isRowBusy}
                            >
                              <option value="user">{t("admin.roleUser")}</option>
                              <option value="admin">{t("admin.roleAdmin")}</option>
                            </select>
                            <button
                              type="button"
                              className="hex-btn-brass"
                              style={{ minHeight: 40, fontSize: 13 }}
                              onClick={() => void handleSaveEditUser(record)}
                              disabled={isRowBusy}
                            >
                              {t("common.save")}
                            </button>
                          </div>
                        ) : null}
                      </div>
                    );
                  })}
                </div>
              )}
            </>
          ) : null}

          {/* Rooms Tab */}
          {tab === "rooms" ? (
            loading && rooms.length === 0 ? (
              <div className="hex-parchment-panel hex-admin-empty">{t("common.loading")}</div>
            ) : rooms.length === 0 ? (
              <div className="hex-parchment-panel hex-admin-empty">{t("admin.noRooms")}</div>
            ) : (
              <div className="hex-admin-list">
                {rooms.map((room) => {
                  const occupied = room.seats.filter((seat) => seat.userId !== null).length;
                  const statusLabel =
                    room.status === "open"
                      ? t("lobby.statusOpen")
                      : room.status === "in_match"
                        ? t("lobby.statusInMatch")
                        : t("lobby.statusClosed");
                  const isRowBusy = busyId === room.id;

                  return (
                    <div key={room.id} className="hex-parchment-panel hex-admin-row">
                      <div className="hex-admin-row-info">
                        <div className="hex-admin-row-title">
                          <span className="hex-room-code-chip">{room.code}</span>
                          <span>{t(`scenarios.${room.gameConfig.scenarioId}.title`)}</span>
                          <span className="hex-pill hex-pill-parchment">{statusLabel}</span>
                        </div>
                        <div className="hex-admin-row-meta">
                          <span className="hex-num">
                            {t("lobby.seatCount", { occupied, total: room.seats.length })}
                          </span>
                          <span>
                            {t("admin.createdAt")}: {formatTimestamp(room.createdAt, locale)}
                          </span>
                        </div>
                      </div>

                      <div className="hex-admin-row-actions">
                        <button
                          type="button"
                          className="hex-btn-danger-light"
                          onClick={() => void handleCloseRoom(room.id)}
                          disabled={room.status === "closed" || isRowBusy}
                        >
                          {t("admin.closeRoom")}
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )
          ) : null}

          {/* Matches Tab */}
          {tab === "matches" ? (
            loading && matches.length === 0 ? (
              <div className="hex-parchment-panel hex-admin-empty">{t("common.loading")}</div>
            ) : matches.length === 0 ? (
              <div className="hex-parchment-panel hex-admin-empty">{t("admin.noMatches")}</div>
            ) : (
              <div className="hex-admin-list">
                {matches.map((match) => {
                  const isRowBusy = busyId === match.id;
                  return (
                    <div key={match.id} className="hex-parchment-panel hex-admin-row">
                      <div className="hex-admin-row-info">
                        <div className="hex-admin-row-title">
                          <span className="hex-mono">#{match.id.slice(0, 8)}</span>
                          <span className="hex-pill hex-pill-parchment">
                            {t(`phases.${match.status}.title`)}
                          </span>
                        </div>
                        <div className="hex-admin-row-meta">
                          <span className="hex-num">
                            {match.playerCount} {t("common.players")}
                          </span>
                          <span>
                            {t("admin.updatedAt")}: {formatTimestamp(match.updatedAt, locale)}
                          </span>
                        </div>
                      </div>

                      <div className="hex-admin-row-actions">
                        <button
                          type="button"
                          className="hex-btn-danger-light"
                          onClick={() => void handleDeleteMatch(match.id)}
                          disabled={isRowBusy}
                        >
                          {t("admin.deleteMatch")}
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )
          ) : null}
        </div>
      </section>
    </div>
  );
}
