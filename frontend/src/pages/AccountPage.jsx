import { useEffect, useState } from "react";
import {
  AlertTriangle,
  Check,
  KeyRound,
  Pencil,
  Plus,
  Store,
  Trash2,
  User,
  UserPlus,
} from "lucide-react";
import PageHeader from "../components/PageHeader";

function Card({ children, className = "" }) {
  return (
    <section className={`rounded-2xl border border-line bg-white p-6 ${className}`}>
      {children}
    </section>
  );
}

export default function AccountPage({
  apiUrl,
  authToken,
  authUser,
  stores,
  activeStoreId,
  onProfileUpdated,
  onStoreRenamed,
  onStoreCreated,
  onStoreDeleted,
  onAccountDeleted,
}) {
  // Profile state
  const [name, setName] = useState(authUser?.name || "");
  const [profileBusy, setProfileBusy] = useState(false);
  const [profileMsg, setProfileMsg] = useState("");
  const [profileErr, setProfileErr] = useState("");

  // Password state
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [pwBusy, setPwBusy] = useState(false);
  const [pwMsg, setPwMsg] = useState("");
  const [pwErr, setPwErr] = useState("");

  // Store management state
  const [editingStore, setEditingStore] = useState("");
  const [renameValue, setRenameValue] = useState("");
  const [newStoreName, setNewStoreName] = useState("");
  const [storeBusy, setStoreBusy] = useState(false);
  const [storeMsg, setStoreMsg] = useState("");
  const [storeErr, setStoreErr] = useState("");
  const [confirmDeleteStore, setConfirmDeleteStore] = useState("");

  // Team sharing state
  const [shareStoreId, setShareStoreId] = useState(activeStoreId || stores[0]?.store_id || "");
  const [shareEmail, setShareEmail] = useState("");
  const [shareRole, setShareRole] = useState("viewer");
  const [shareBusy, setShareBusy] = useState(false);
  const [shareMsg, setShareMsg] = useState("");
  const [shareErr, setShareErr] = useState("");

  // Account deletion state
  const [deletePassword, setDeletePassword] = useState("");
  const [deleteConfirmText, setDeleteConfirmText] = useState("");
  const [deleteBusy, setDeleteBusy] = useState(false);
  const [deleteErr, setDeleteErr] = useState("");

  useEffect(() => {
    setName(authUser?.name || "");
  }, [authUser?.name]);

  useEffect(() => {
    if (!shareStoreId && (activeStoreId || stores[0]?.store_id)) {
      setShareStoreId(activeStoreId || stores[0]?.store_id || "");
    }
  }, [activeStoreId, stores, shareStoreId]);

  const headers = {
    "Content-Type": "application/json",
    Authorization: `Bearer ${authToken}`,
  };

  const saveProfile = async (e) => {
    e.preventDefault();
    setProfileBusy(true);
    setProfileMsg("");
    setProfileErr("");
    try {
      const res = await fetch(`${apiUrl}/auth/me`, {
        method: "PATCH",
        headers,
        body: JSON.stringify({ name: name.trim() }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.detail || `Status ${res.status}`);
      onProfileUpdated(data.access_token, data.user);
      setProfileMsg("Display name updated.");
    } catch (err) {
      setProfileErr(err.message);
    } finally {
      setProfileBusy(false);
    }
  };

  const savePassword = async (e) => {
    e.preventDefault();
    setPwBusy(true);
    setPwMsg("");
    setPwErr("");
    try {
      const res = await fetch(`${apiUrl}/auth/me`, {
        method: "PATCH",
        headers,
        body: JSON.stringify({
          current_password: currentPassword,
          new_password: newPassword,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.detail || `Status ${res.status}`);
      onProfileUpdated(data.access_token, data.user);
      setCurrentPassword("");
      setNewPassword("");
      setPwMsg("Password updated.");
    } catch (err) {
      setPwErr(err.message);
    } finally {
      setPwBusy(false);
    }
  };

  const submitRename = async (oldId) => {
    const nextId = renameValue.trim();
    if (!nextId || nextId === oldId) {
      setEditingStore("");
      return;
    }
    setStoreBusy(true);
    setStoreMsg("");
    setStoreErr("");
    try {
      const res = await fetch(`${apiUrl}/stores/${encodeURIComponent(oldId)}`, {
        method: "PATCH",
        headers,
        body: JSON.stringify({ new_store_id: nextId }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.detail || `Status ${res.status}`);
      setEditingStore("");
      setRenameValue("");
      setStoreMsg(`Renamed "${oldId}" to "${data.store_id}".`);
      if (shareStoreId === oldId) setShareStoreId(data.store_id);
      onStoreRenamed(oldId, data.store_id);
    } catch (err) {
      setStoreErr(err.message);
    } finally {
      setStoreBusy(false);
    }
  };

  const submitCreateStore = async (e) => {
    e.preventDefault();
    const sid = newStoreName.trim();
    if (!sid) return;
    setStoreBusy(true);
    setStoreMsg("");
    setStoreErr("");
    try {
      const res = await fetch(`${apiUrl}/stores`, {
        method: "POST",
        headers,
        body: JSON.stringify({ store_id: sid }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.detail || `Status ${res.status}`);
      setNewStoreName("");
      setStoreMsg(`Created store "${data.store_id}".`);
      onStoreCreated(data.store_id);
    } catch (err) {
      setStoreErr(err.message);
    } finally {
      setStoreBusy(false);
    }
  };

  const submitDeleteStore = async (sid) => {
    setStoreBusy(true);
    setStoreMsg("");
    setStoreErr("");
    try {
      const res = await fetch(`${apiUrl}/stores/${encodeURIComponent(sid)}`, {
        method: "DELETE",
        headers,
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.detail || `Status ${res.status}`);
      setConfirmDeleteStore("");
      setStoreMsg(`Deleted store "${sid}".`);
      onStoreDeleted(sid, data.stores || []);
    } catch (err) {
      setStoreErr(err.message);
    } finally {
      setStoreBusy(false);
    }
  };

  const submitShare = async (e) => {
    e.preventDefault();
    if (!shareStoreId || !shareEmail.trim()) return;
    setShareBusy(true);
    setShareMsg("");
    setShareErr("");
    try {
      const res = await fetch(`${apiUrl}/stores/${encodeURIComponent(shareStoreId)}/share`, {
        method: "POST",
        headers,
        body: JSON.stringify({ email: shareEmail.trim(), role: shareRole }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.detail || `Status ${res.status}`);
      setShareEmail("");
      setShareMsg(`Shared "${shareStoreId}" with ${data.shared_with} (${data.role}).`);
    } catch (err) {
      setShareErr(err.message);
    } finally {
      setShareBusy(false);
    }
  };

  const submitDeleteAccount = async (e) => {
    e.preventDefault();
    if (deleteConfirmText.trim().toUpperCase() !== "DELETE" || !deletePassword) return;
    setDeleteBusy(true);
    setDeleteErr("");
    try {
      const res = await fetch(`${apiUrl}/auth/delete-account`, {
        method: "POST",
        headers,
        body: JSON.stringify({ password: deletePassword }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.detail || `Status ${res.status}`);
      onAccountDeleted();
    } catch (err) {
      setDeleteErr(err.message);
    } finally {
      setDeleteBusy(false);
    }
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title="Account & Store Settings"
        purpose="Manage your profile, rename or remove store workspaces, invite teammates, or delete your account."
        action="Changes to store names update all linked orders, products, and customer analytics automatically."
      />

      <div className="grid gap-6 lg:grid-cols-2">
        {/* Profile details */}
        <Card>
          <div className="flex items-center gap-2">
            <User className="h-4 w-4 text-pine" />
            <h2 className="text-base font-semibold text-ink">Profile</h2>
          </div>
          <p className="mt-1 text-sm text-muted">
            Update how your name appears in Blutrix Store Insights.
          </p>

          <form onSubmit={saveProfile} className="mt-4 space-y-3">
            <label className="block text-xs font-semibold text-muted">
              Display name
              <input
                type="text"
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
                className="mt-1 block w-full rounded-lg border border-line bg-page px-3 py-2 text-sm text-ink"
              />
            </label>

            <div className="grid grid-cols-2 gap-3 text-xs">
              <div className="rounded-lg border border-line bg-page px-3 py-2">
                <p className="text-muted">Email</p>
                <p className="mt-0.5 truncate font-semibold text-ink">{authUser?.email || "—"}</p>
              </div>
              <div className="rounded-lg border border-line bg-page px-3 py-2">
                <p className="text-muted">Account type</p>
                <p className="mt-0.5 font-semibold capitalize text-ink">
                  {authUser?.role || "merchant"}
                </p>
              </div>
            </div>

            {profileMsg && (
              <p className="rounded-lg bg-mint px-3 py-2 text-xs font-medium text-pine-dark">
                {profileMsg}
              </p>
            )}
            {profileErr && (
              <p className="rounded-lg bg-red-50 px-3 py-2 text-xs font-medium text-red-800">
                {profileErr}
              </p>
            )}

            <button
              type="submit"
              disabled={profileBusy}
              className="inline-flex items-center gap-1.5 rounded-lg bg-pine px-4 py-2 text-sm font-semibold text-white hover:bg-pine-dark disabled:opacity-50"
            >
              <Check className="h-4 w-4" />
              {profileBusy ? "Saving..." : "Save profile"}
            </button>
          </form>
        </Card>

        {/* Change password */}
        <Card>
          <div className="flex items-center gap-2">
            <KeyRound className="h-4 w-4 text-pine" />
            <h2 className="text-base font-semibold text-ink">Change Password</h2>
          </div>
          <p className="mt-1 text-sm text-muted">
            Choose a new password with at least 6 characters.
          </p>

          <form onSubmit={savePassword} className="mt-4 space-y-3">
            <label className="block text-xs font-semibold text-muted">
              Current password
              <input
                type="password"
                required
                value={currentPassword}
                onChange={(e) => setCurrentPassword(e.target.value)}
                className="mt-1 block w-full rounded-lg border border-line bg-page px-3 py-2 text-sm text-ink"
              />
            </label>
            <label className="block text-xs font-semibold text-muted">
              New password
              <input
                type="password"
                required
                minLength={6}
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                placeholder="At least 6 characters"
                className="mt-1 block w-full rounded-lg border border-line bg-page px-3 py-2 text-sm text-ink"
              />
            </label>

            {pwMsg && (
              <p className="rounded-lg bg-mint px-3 py-2 text-xs font-medium text-pine-dark">
                {pwMsg}
              </p>
            )}
            {pwErr && (
              <p className="rounded-lg bg-red-50 px-3 py-2 text-xs font-medium text-red-800">
                {pwErr}
              </p>
            )}

            <button
              type="submit"
              disabled={pwBusy}
              className="inline-flex items-center gap-1.5 rounded-lg border border-line bg-page px-4 py-2 text-sm font-semibold text-ink hover:border-pine disabled:opacity-50"
            >
              {pwBusy ? "Updating..." : "Update password"}
            </button>
          </form>
        </Card>
      </div>

      {/* Store Workspaces */}
      <Card>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <div className="flex items-center gap-2">
              <Store className="h-4 w-4 text-pine" />
              <h2 className="text-base font-semibold text-ink">Your Stores</h2>
            </div>
            <p className="mt-1 text-sm text-muted">
              Rename a store workspace, add another brand, or delete a store you no longer need.
            </p>
          </div>
        </div>

        {storeMsg && (
          <p className="mt-4 rounded-lg bg-mint px-3 py-2 text-xs font-medium text-pine-dark">
            {storeMsg}
          </p>
        )}
        {storeErr && (
          <p className="mt-4 rounded-lg bg-red-50 px-3 py-2 text-xs font-medium text-red-800">
            {storeErr}
          </p>
        )}

        <ul className="mt-4 divide-y divide-line rounded-xl border border-line bg-page">
          {stores.length === 0 ? (
            <li className="px-4 py-4 text-sm text-muted">No stores yet. Create one below.</li>
          ) : (
            stores.map((s) => {
              const sid = s.store_id;
              const isEditing = editingStore === sid;
              const isDeleting = confirmDeleteStore === sid;
              return (
                <li
                  key={sid}
                  className="flex flex-wrap items-center justify-between gap-3 px-4 py-3"
                >
                  {isEditing ? (
                    <div className="flex flex-1 flex-wrap items-center gap-2">
                      <input
                        type="text"
                        value={renameValue}
                        onChange={(e) => setRenameValue(e.target.value)}
                        className="min-w-[180px] flex-1 rounded-lg border border-pine bg-white px-3 py-1.5 text-sm text-ink"
                        autoFocus
                      />
                      <button
                        type="button"
                        disabled={storeBusy}
                        onClick={() => submitRename(sid)}
                        className="rounded-lg bg-pine px-3 py-1.5 text-xs font-semibold text-white hover:bg-pine-dark"
                      >
                        Save name
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setEditingStore("");
                          setRenameValue("");
                        }}
                        className="rounded-lg border border-line bg-white px-3 py-1.5 text-xs font-semibold text-muted"
                      >
                        Cancel
                      </button>
                    </div>
                  ) : (
                    <>
                      <div>
                        <div className="flex items-center gap-2">
                          <span className="text-sm font-semibold text-ink">{sid}</span>
                          {sid === activeStoreId && (
                            <span className="rounded-full bg-mint px-2 py-0.5 text-[11px] font-semibold text-pine-dark">
                              Active
                            </span>
                          )}
                        </div>
                        <p className="text-xs text-muted">
                          {s.products ?? 0} products · {s.customers ?? 0} customers
                        </p>
                      </div>

                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => {
                            setEditingStore(sid);
                            setRenameValue(sid);
                            setConfirmDeleteStore("");
                          }}
                          className="inline-flex items-center gap-1 rounded-lg border border-line bg-white px-2.5 py-1.5 text-xs font-semibold text-ink hover:border-pine"
                        >
                          <Pencil className="h-3.5 w-3.5" />
                          Rename
                        </button>

                        {isDeleting ? (
                          <div className="flex items-center gap-1.5">
                            <button
                              type="button"
                              disabled={storeBusy}
                              onClick={() => submitDeleteStore(sid)}
                              className="rounded-lg bg-red-600 px-2.5 py-1.5 text-xs font-semibold text-white hover:bg-red-700"
                            >
                              Confirm delete
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteStore("")}
                              className="rounded-lg border border-line bg-white px-2.5 py-1.5 text-xs font-semibold text-muted"
                            >
                              Cancel
                            </button>
                          </div>
                        ) : (
                          <button
                            type="button"
                            onClick={() => {
                              setConfirmDeleteStore(sid);
                              setEditingStore("");
                            }}
                            className="inline-flex items-center gap-1 rounded-lg border border-red-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-red-700 hover:bg-red-50"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                            Delete
                          </button>
                        )}
                      </div>
                    </>
                  )}
                </li>
              );
            })
          )}
        </ul>

        <form onSubmit={submitCreateStore} className="mt-4 flex flex-wrap items-center gap-2">
          <input
            type="text"
            value={newStoreName}
            onChange={(e) => setNewStoreName(e.target.value)}
            placeholder="New store name (e.g. roastery-india)"
            className="min-w-[220px] flex-1 rounded-lg border border-line bg-page px-3 py-2 text-sm text-ink"
          />
          <button
            type="submit"
            disabled={storeBusy || !newStoreName.trim()}
            className="inline-flex items-center gap-1.5 rounded-lg bg-pine px-4 py-2 text-sm font-semibold text-white hover:bg-pine-dark disabled:opacity-50"
          >
            <Plus className="h-4 w-4" />
            Add store
          </button>
        </form>
      </Card>

      {/* Team Access */}
      {stores.length > 0 && (
        <Card>
          <div className="flex items-center gap-2">
            <UserPlus className="h-4 w-4 text-pine" />
            <h2 className="text-base font-semibold text-ink">Share Store with a Teammate</h2>
          </div>
          <p className="mt-1 text-sm text-muted">
            Give another registered Blutrix Store Insights user access to one of your stores.
          </p>

          <form onSubmit={submitShare} className="mt-4 grid gap-3 sm:grid-cols-4">
            <select
              value={shareStoreId}
              onChange={(e) => setShareStoreId(e.target.value)}
              className="rounded-lg border border-line bg-page px-3 py-2 text-sm text-ink"
            >
              {stores.map((s) => (
                <option key={s.store_id} value={s.store_id}>
                  {s.store_id}
                </option>
              ))}
            </select>
            <input
              type="email"
              required
              value={shareEmail}
              onChange={(e) => setShareEmail(e.target.value)}
              placeholder="teammate@brand.com"
              className="rounded-lg border border-line bg-page px-3 py-2 text-sm text-ink sm:col-span-2"
            />
            <div className="flex gap-2">
              <select
                value={shareRole}
                onChange={(e) => setShareRole(e.target.value)}
                className="rounded-lg border border-line bg-page px-2.5 py-2 text-sm text-ink"
              >
                <option value="viewer">Viewer</option>
                <option value="owner">Owner</option>
              </select>
              <button
                type="submit"
                disabled={shareBusy}
                className="flex-1 rounded-lg bg-pine px-3 py-2 text-sm font-semibold text-white hover:bg-pine-dark disabled:opacity-50"
              >
                {shareBusy ? "..." : "Share"}
              </button>
            </div>
          </form>

          {shareMsg && (
            <p className="mt-3 rounded-lg bg-mint px-3 py-2 text-xs font-medium text-pine-dark">
              {shareMsg}
            </p>
          )}
          {shareErr && (
            <p className="mt-3 rounded-lg bg-red-50 px-3 py-2 text-xs font-medium text-red-800">
              {shareErr}
            </p>
          )}
        </Card>
      )}

      {/* Danger Zone: Delete Account */}
      <Card className="border-red-200 bg-red-50/40">
        <div className="flex items-center gap-2 text-red-800">
          <AlertTriangle className="h-4 w-4" />
          <h2 className="text-base font-semibold">Delete Account</h2>
        </div>
        <p className="mt-1 text-sm text-red-900/80">
          Permanently deletes your login and all data for stores owned only by you. This cannot be
          undone.
        </p>

        <form onSubmit={submitDeleteAccount} className="mt-4 grid gap-3 sm:grid-cols-3">
          <input
            type="password"
            required
            value={deletePassword}
            onChange={(e) => setDeletePassword(e.target.value)}
            placeholder="Confirm your password"
            className="rounded-lg border border-red-200 bg-white px-3 py-2 text-sm text-ink"
          />
          <input
            type="text"
            required
            value={deleteConfirmText}
            onChange={(e) => setDeleteConfirmText(e.target.value)}
            placeholder='Type "DELETE" to confirm'
            className="rounded-lg border border-red-200 bg-white px-3 py-2 text-sm text-ink"
          />
          <button
            type="submit"
            disabled={
              deleteBusy ||
              !deletePassword ||
              deleteConfirmText.trim().toUpperCase() !== "DELETE"
            }
            className="rounded-lg bg-red-600 px-4 py-2 text-sm font-semibold text-white hover:bg-red-700 disabled:opacity-40"
          >
            {deleteBusy ? "Deleting..." : "Permanently delete account"}
          </button>
        </form>

        {deleteErr && (
          <p className="mt-3 rounded-lg bg-red-100 px-3 py-2 text-xs font-medium text-red-900">
            {deleteErr}
          </p>
        )}
      </Card>
    </div>
  );
}
