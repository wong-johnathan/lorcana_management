import { useEffect, useId, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { inventory as inventoryApi, profile as profileApi, settings as settingsApi } from "../services/api";
import type { InventoryPolicy, ProfileImageUpload, UserProfile, UserProfileUpdate, UserSettings } from "../types";
import ProfileForm from "../components/profile/ProfileForm";
import ProfileImageUploader from "../components/profile/ProfileImageUploader";
import AccountSettingsPanel from "../components/profile/AccountSettingsPanel";
import KeepPolicyPanel from "../components/inventory/KeepPolicyPanel";
import BulkInventoryPreview from "../components/inventory/BulkInventoryPreview";
import TransactionHistory from "../components/profile/TransactionHistory";
import { useAuth } from "../context/AuthContext";
import { copyTextToClipboard } from "../utils/clipboard";

export default function SettingsPage() {
  const { user, googleClientId, linkGoogleAccount, deleteAccount } = useAuth();
  const navigate = useNavigate();
  const [settings, setSettings] = useState<UserSettings | null>(null);
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [keepPolicy, setKeepPolicy] = useState<InventoryPolicy | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [trimOpen, setTrimOpen] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [linkingGoogle, setLinkingGoogle] = useState(false);
  const [deletingAccount, setDeletingAccount] = useState(false);
  const [copied, setCopied] = useState(false);
  const [shareCopied, setShareCopied] = useState(false);
  const [shareFailed, setShareFailed] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  const shareHelperId = useId();
  const shareTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (shareTimerRef.current) clearTimeout(shareTimerRef.current);
    };
  }, []);

  useEffect(() => {
    Promise.all([settingsApi.get(), profileApi.get(), inventoryApi.getPolicy()])
      .then(([nextSettings, nextProfile, nextPolicy]) => {
        setSettings(nextSettings);
        setProfile(nextProfile);
        setKeepPolicy(nextPolicy);
      })
      .catch((err) => setError(err?.message || "Failed to load settings"))
      .finally(() => setLoading(false));
  }, []);

  const handleToggle = async () => {
    if (!settings) return;
    if (!settings.publicEnabled && !user?.emailVerifiedAt) {
      setError("Verify your Google email before publishing your profile.");
      return;
    }
    setSaving(true);
    setError(null);
    try {
      const next = await settingsApi.update({ publicEnabled: !settings.publicEnabled });
      setSettings(next);
    } catch (err: any) {
      setError(err?.message || "Failed to update settings");
    } finally {
      setSaving(false);
    }
  };

  const handleProfileSave = async (data: UserProfileUpdate) => {
    setSaving(true);
    setError(null);
    setSuccess(null);
    try {
      const next = await profileApi.update(data);
      setProfile(next);
      setSuccess("Profile saved");
    } catch (err: any) {
      setError(err?.message || "Failed to save profile");
    } finally {
      setSaving(false);
    }
  };

  const handleKeepPolicySave = async (data: InventoryPolicy) => {
    setSaving(true);
    setError(null);
    setSuccess(null);
    try {
      setKeepPolicy(await inventoryApi.updatePolicy(data));
      setSuccess("Keep policy saved");
    } catch (err: any) {
      setError(err?.message || "Failed to save keep policy");
    } finally {
      setSaving(false);
    }
  };

  const handlePhotoUpload = async (payload: ProfileImageUpload) => {
    setUploading(true);
    setError(null);
    try {
      const next = await profileApi.uploadPhoto(payload);
      setProfile(next);
      setSuccess("Profile picture saved");
    } catch (err: any) {
      setError(err?.message || "Failed to upload profile picture");
    } finally {
      setUploading(false);
    }
  };

  const handlePhotoDelete = async () => {
    setUploading(true);
    setError(null);
    try {
      await profileApi.deletePhoto();
      setProfile((current) => current ? { ...current, profileImageUrl: null, profileImageObjectKey: null } : current);
    } catch (err: any) {
      setError(err?.message || "Failed to delete profile picture");
    } finally {
      setUploading(false);
    }
  };

  const handleCopy = async () => {
    if (!settings) return;
    const url = `${window.location.origin}${settings.publicUrl}`;
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      const input = document.createElement("input");
      input.value = url;
      document.body.appendChild(input);
      input.select();
      document.execCommand("copy");
      document.body.removeChild(input);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    }
  };

  const handleShareProfile = async () => {
    if (!user) return;
    const url = `${window.location.origin}/marketplace/seller/${user.id}`;
    const ok = await copyTextToClipboard(url);
    if (ok) {
      setShareCopied(true);
      setShareFailed(false);
      if (shareTimerRef.current) clearTimeout(shareTimerRef.current);
      shareTimerRef.current = setTimeout(() => setShareCopied(false), 2000);
    } else {
      setShareCopied(false);
      setShareFailed(true);
    }
  };

  const handleLinkGoogle = async (credential: string) => {
    setLinkingGoogle(true);
    setError(null);
    setSuccess(null);
    try {
      await linkGoogleAccount(credential);
      setSuccess("Google account linked");
    } catch (err: any) {
      setError(err?.message || "Failed to link Google account");
    } finally {
      setLinkingGoogle(false);
    }
  };

  const handleDeleteAccount = async (confirmUsername: string, confirmText: string) => {
    setDeletingAccount(true);
    setError(null);
    setSuccess(null);
    try {
      await deleteAccount(confirmUsername, confirmText);
      navigate("/login", { replace: true });
    } catch (err: any) {
      setError(err?.message || "Failed to delete account");
      setDeletingAccount(false);
      throw err;
    }
  };

  if (loading) {
    return (
      <div className="flex items-center justify-center min-h-[60vh]">
        <div className="text-gray-400">Loading...</div>
      </div>
    );
  }

  if (!settings || !profile || !keepPolicy) {
    return (
      <div className="flex items-center justify-center min-h-[60vh]">
        <div className="text-red-400">{error || "Failed to load settings"}</div>
      </div>
    );
  }

  return (
    <div className="max-w-3xl mx-auto p-4 space-y-6">
      <div>
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
          <h2 className="mr-auto text-lg font-semibold">Profile Settings</h2>
          {user && (
            <button
              type="button"
              aria-describedby={shareHelperId}
              onClick={handleShareProfile}
              className="inline-flex items-center gap-2 rounded-lg border border-gray-700 bg-gray-900 px-3 py-1.5 text-sm font-medium text-gray-200 transition-colors hover:border-amber-500/60 hover:text-amber-300 focus:outline-none focus-visible:ring-2 focus-visible:ring-amber-400 focus-visible:ring-offset-2 focus-visible:ring-offset-gray-950"
            >
              <span aria-hidden="true">{shareCopied ? "✓" : "↗"}</span>
              {shareCopied ? "Copied!" : "Share profile"}
            </button>
          )}
        </div>
        <p id={shareHelperId} className="mt-2 text-sm text-gray-400">
          Anyone with the link can view your public seller page.
        </p>
        {shareCopied && (
          <span role="status" className="sr-only">
            Profile link copied to clipboard.
          </span>
        )}
        {shareFailed && user && (
          <div role="status" className="mt-2 rounded-lg border border-red-900 bg-red-950/40 p-3 text-sm text-red-200">
            <p>Couldn’t copy the link. Copy it from here:</p>
            <p className="mt-1 select-all font-mono break-all text-red-100">
              {`${window.location.origin}/marketplace/seller/${user.id}`}
            </p>
          </div>
        )}
      </div>
      <div className={`rounded-lg border p-3 text-sm ${user?.emailVerifiedAt ? "border-emerald-900 bg-emerald-950/40 text-emerald-300" : "border-amber-900 bg-amber-950/30 text-amber-200"}`}>
        {user?.emailVerifiedAt
          ? `Email verified${user.email ? `: ${user.email}` : ""}`
          : "Verify your Google email before publishing your collection or contact fields."}
      </div>
      {error && <div className="rounded-lg border border-red-900 bg-red-950/40 p-3 text-sm text-red-300">{error}</div>}
      {success && <div className="rounded-lg border border-emerald-900 bg-emerald-950/40 p-3 text-sm text-emerald-300">{success}</div>}

      {user && (
        <div className="bg-gray-900 rounded-lg border border-gray-800 p-4">
          <AccountSettingsPanel
            user={user}
            googleClientId={googleClientId}
            linking={linkingGoogle}
            deleting={deletingAccount}
            onLinkGoogle={handleLinkGoogle}
            onDeleteAccount={handleDeleteAccount}
          />
        </div>
      )}

      <div className="bg-gray-900 rounded-lg border border-gray-800 p-4 space-y-4">
        <div className="flex items-center justify-between">
          <div>
            <h3 className="font-medium">Public Collection</h3>
            <p className="text-sm text-gray-400 mt-1">Share a read-only view of your collection with anyone</p>
          </div>
          <button
            onClick={handleToggle}
            disabled={saving || (!settings.publicEnabled && !user?.emailVerifiedAt)}
            className={`relative inline-flex h-6 w-11 items-center rounded-full transition-colors focus:outline-none focus:ring-2 focus:ring-amber-400 focus:ring-offset-2 focus:ring-offset-gray-900 ${settings.publicEnabled ? "bg-amber-500" : "bg-gray-700"}`}
            role="switch"
            aria-checked={settings.publicEnabled}
          >
            <span className={`inline-block h-4 w-4 transform rounded-full bg-white transition-transform ${settings.publicEnabled ? "translate-x-6" : "translate-x-1"}`} />
          </button>
        </div>

        {settings.publicEnabled && (
          <div className="bg-gray-800 rounded-lg p-3 flex items-center gap-3">
            <input type="text" readOnly value={`${window.location.origin}${settings.publicUrl}`} className="flex-1 bg-transparent text-sm text-gray-300 outline-none truncate" />
            <button onClick={handleCopy} className="text-sm font-medium text-amber-400 hover:text-amber-300 transition-colors whitespace-nowrap">
              {copied ? "Copied!" : "Copy link"}
            </button>
          </div>
        )}
      </div>

      <div className="bg-gray-900 rounded-lg border border-gray-800 p-4 space-y-4">
        <KeepPolicyPanel
          policy={keepPolicy}
          saving={saving}
          onSave={handleKeepPolicySave}
        />
        <button type="button" disabled={saving} onClick={() => setTrimOpen(true)} className="rounded bg-red-800 px-4 py-2 text-sm disabled:opacity-50">Remove Extras</button>
        <p className="text-sm text-gray-400">Review a server preview using your saved keep policy before removing surplus copies.</p>
        {trimOpen && <BulkInventoryPreview action="TRIM" onClose={() => setTrimOpen(false)} onCommitted={async () => {
          await Promise.all([inventoryApi.list(), inventoryApi.stats()]);
          setSuccess("Remove Extras completed. Collection and stats refreshed.");
        }} />}
      </div>

      <div className="bg-gray-900 rounded-lg border border-gray-800 p-4 space-y-4">
        <div>
          <h3 className="font-medium">Profile picture</h3>
          <p className="mt-1 text-sm text-gray-400">Crop, zoom, rotate, and preview before saving. Edited images are uploaded through the object storage layer.</p>
        </div>
        <ProfileImageUploader profileImageUrl={profile.profileImageUrl} uploading={uploading} onUpload={handlePhotoUpload} onDelete={handlePhotoDelete} />
      </div>

      <div className="bg-gray-900 rounded-lg border border-gray-800 p-4 space-y-4">
        <div>
          <h3 className="font-medium">Public profile information</h3>
          <p className="mt-1 text-sm text-gray-400">All fields are optional. Private fields never appear on shared collection links.</p>
        </div>
        <ProfileForm profile={profile} saving={saving} canExposeContactFields={Boolean(user?.emailVerifiedAt)} onSubmit={handleProfileSave} />
      </div>

      <TransactionHistory />

    </div>
  );
}
