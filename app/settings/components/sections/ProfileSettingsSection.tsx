"use client"

import Link from "next/link"
import { useState, useEffect, useRef } from "react"
import { Camera, Check, ExternalLink, Trash2, Upload } from "lucide-react"
import { useLanguage } from "@/components/i18n/LanguageProviderClient"
import { useMessages } from "@/components/i18n/useMessages"
import { ProfileImagePreviewController } from "@/components/identity/ProfileImagePreviewController"
import { setProfileAvatarUrl, uploadProfileImage, AVATAR_PRESET_EMOJI } from "@/lib/avatar"
import { MAX_PROFILE_IMAGE_MB, PROFILE_IMAGE_ACCEPT_ATTRIBUTE } from "@/lib/avatar/profileImageLimits"
import { AvatarCropDialog, shouldCropBeforeUpload } from "@/components/identity/AvatarCropDialog"
import { AVATAR_PRESETS, AVATAR_PRESET_LABELS, AVATAR_PRESET_LABEL_KEYS, type AvatarPresetId } from "@/lib/signup/avatar-presets"
import { tOr } from "@/lib/i18n/tInterpolate"
import { SUPPORTED_SPORTS } from "@/lib/sport-scope"
import type { SettingsOnSave, SettingsProfile } from "./settings-types"
import { MAX_DISPLAY_NAME_LENGTH } from "@/lib/user-settings/types"
import { useSavedFlash } from "./useSavedFlash"
import { useUnsavedGuard } from "../unsavedGuard"
import { profileScreenMessages } from "./settingsScreensMessages"

/** The server keeps 160 characters (app/api/user/profile handleProfileWrite); say so before it truncates. */
const BIO_MAX = 160

type PhotoMessage = { tone: "ok" | "error"; text: string } | null

export function ProfileSettingsSection({
  profile,
  saving,
  onSave,
  onRefetch,
}: {
  profile: SettingsProfile
  saving: boolean
  onSave: SettingsOnSave
  onRefetch: () => void
  /**
   * @deprecated Unused since avatar upload moved off `/api/chat/upload` onto the dedicated
   * avatar route, which is not league-scoped. Kept in the type so existing callers still
   * compile; drop it and its call sites when they are next touched.
   */
  uploadLeagueId?: string | null
}) {
  const { t } = useLanguage()
  const m = useMessages(profileScreenMessages)
  const [displayName, setDisplayName] = useState(profile?.displayName ?? "")
  const [bio, setBio] = useState(profile?.bio ?? "")
  const [sports, setSports] = useState<string[]>(profile?.preferredSports ?? [])
  const savedFlash = useSavedFlash()
  const sportsKey = (profile?.preferredSports ?? []).join(",")
  const [avatarPreset, setAvatarPreset] = useState<string | null>(profile?.avatarPreset ?? null)
  const [avatarSelectionTouched, setAvatarSelectionTouched] = useState(false)
  const [uploading, setUploading] = useState(false)
  const [removing, setRemoving] = useState(false)
  const [photoMessage, setPhotoMessage] = useState<PhotoMessage>(null)
  const [saveFailed, setSaveFailed] = useState(false)
  const [previewObjectUrl, setPreviewObjectUrl] = useState<string | null>(null)
  const [dragOver, setDragOver] = useState(false)
  /** Non-null while the crop dialog is framing a freshly picked file. */
  const [cropFile, setCropFile] = useState<File | null>(null)
  const fileInputRef = useRef<HTMLInputElement>(null)

  /*
   * ⚠ ONE EFFECT PER FIELD, EACH KEYED ON ITS OWN SAVED VALUE. These were one effect keyed on all
   * four, so a change to any saved value reset every draft. Uploading a photo clears the stored
   * avatar preset on the server — and for anyone who had picked a preset at signup, that wiped the
   * name and bio they had typed and not yet saved.
   */
  useEffect(() => {
    setDisplayName(profile?.displayName ?? "")
  }, [profile?.displayName])
  useEffect(() => {
    setBio(profile?.bio ?? "")
  }, [profile?.bio])
  useEffect(() => {
    setSports(profile?.preferredSports ?? [])
    // Keyed on the joined list, not the array: a refetch hands back a new array with the same
    // sports, and an identity dependency would wipe an unsaved edit every time.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sportsKey])
  useEffect(() => {
    setAvatarPreset(profile?.avatarPreset ?? null)
    setAvatarSelectionTouched(false)
  }, [profile?.avatarPreset])

  /*
   * The local preview of a just-uploaded file stays up until the saved URL arrives. Dropping it
   * the moment the upload returned showed the OLD avatar for the length of the refetch — a
   * picture that visibly un-uploads itself for a second.
   */
  useEffect(() => {
    setPreviewObjectUrl((prev) => {
      if (prev) URL.revokeObjectURL(prev)
      return null
    })
  }, [profile?.profileImageUrl])

  const savedPhotoUrl = profile?.profileImageUrl ?? null
  /** A photo wins over a preset until the user picks a preset in this draft. */
  const photoShowing = Boolean(previewObjectUrl || savedPhotoUrl) && !avatarSelectionTouched
  const avatarDirty =
    avatarSelectionTouched && (avatarPreset !== (profile?.avatarPreset ?? null) || Boolean(savedPhotoUrl))
  /*
   * Compared the way the server stores them (trimmed), or a trailing space reads as an unsaved
   * change that no save can ever clear. Sports compare in order: the first one is the default sport.
   */
  const dirty =
    displayName.trim() !== (profile?.displayName ?? "").trim() ||
    bio.trim() !== (profile?.bio ?? "").trim() ||
    sports.join(",") !== sportsKey ||
    avatarDirty
  // Another tab, the hub, Home or a reload asks before this draft is thrown away.
  useUnsavedGuard(dirty)

  const touch = () => {
    savedFlash.clear()
    setSaveFailed(false)
  }

  const resetDraft = () => {
    touch()
    setDisplayName(profile?.displayName ?? "")
    setBio(profile?.bio ?? "")
    setSports(profile?.preferredSports ?? [])
    setAvatarPreset(profile?.avatarPreset ?? null)
    setAvatarSelectionTouched(false)
    setPhotoMessage(null)
  }

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!dirty || saving) return
    setPhotoMessage(null)
    touch()
    const ok = await onSave({
      displayName: displayName.trim() || null,
      bio: bio.trim() || null,
      /* Order is meaning: the first sport is the default Preferences shows. */
      preferredSports: sports.length > 0 ? sports : null,
      avatarPreset: (avatarPreset as AvatarPresetId) || null,
      avatarUrl: avatarSelectionTouched ? null : undefined,
    })
    if (ok) savedFlash.flash()
    else setSaveFailed(true)
  }

  const toggleSport = (sport: string) => {
    touch()
    setSports((prev) => (prev.includes(sport) ? prev.filter((s) => s !== sport) : [...prev, sport]))
  }

  const pickPreset = (id: string | null) => {
    touch()
    setPhotoMessage(null)
    setAvatarPreset(id)
    setAvatarSelectionTouched(true)
  }

  /*
   * ⚠ THIS USED TO POST TO `/api/chat/upload` AND IT FAILED FOR EVERY GOOGLE SIGN-IN.
   * That route is gated by `requireVerifiedUser`, which demands `ageConfirmedAt` — a field
   * no OAuth sign-in ever writes — so changing a profile picture returned 403
   * `AGE_REQUIRED` here while the identical action on `/profile` succeeded. It also
   * needed a follow-up PATCH to clear the preset; the avatar route now does that itself.
   */
  const runUpload = async (file: File) => {
    setPreviewObjectUrl((prev) => {
      if (prev) URL.revokeObjectURL(prev)
      return URL.createObjectURL(file)
    })
    setPhotoMessage(null)
    setUploading(true)
    const result = await uploadProfileImage(file).finally(() => setUploading(false))
    if (result.ok) {
      /*
       * The upload is already saved and already cleared the stored preset. A preset tapped
       * earlier in this draft would otherwise still be pending, and the next "Save profile"
       * would delete the photo that was just uploaded.
       */
      setAvatarPreset(null)
      setAvatarSelectionTouched(false)
      setPhotoMessage({ tone: "ok", text: m.photoUpdated })
      onRefetch()
    } else {
      setPreviewObjectUrl((prev) => {
        if (prev) URL.revokeObjectURL(prev)
        return null
      })
      setPhotoMessage({ tone: "error", text: result.error ?? t("settings.profile.uploadFailed") })
    }
    return result.ok
  }

  /** One door for the file picker and for a dropped file. */
  const acceptFile = async (file: File) => {
    setPhotoMessage(null)
    /*
     * Only a file that is not a picture at all stops here. Other image types (AVIF, BMP) go to
     * the cropper, which re-encodes them as JPEG and says so itself if it cannot open one.
     */
    if (!file.type.startsWith("image/")) {
      setPhotoMessage({ tone: "error", text: m.notAnImage })
      return
    }
    // GIFs skip the cropper — a canvas crop would flatten the animation.
    if (shouldCropBeforeUpload(file)) {
      setCropFile(file)
      return
    }
    await runUpload(file)
  }

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    // Cleared before any await so picking the SAME file again still fires a change event.
    e.target.value = ""
    if (!file) return
    await acceptFile(file)
  }

  const handleCropConfirm = async (cropped: File) => {
    const ok = await runUpload(cropped)
    // Keep the dialog open on failure so the framing is not lost with the error.
    if (ok) setCropFile(null)
  }

  const handleRemoveImage = async () => {
    setPhotoMessage(null)
    setRemoving(true)
    try {
      const result = await setProfileAvatarUrl(null)
      if (result.ok) {
        setPhotoMessage({ tone: "ok", text: m.photoRemoved })
        onRefetch()
      } else {
        setPhotoMessage({ tone: "error", text: result.error ?? t("settings.profile.removeFailed") })
      }
    } catch {
      setPhotoMessage({ tone: "error", text: t("settings.profile.removeFailed") })
    } finally {
      // Always: a stuck flag disables Upload, Remove and the avatar button until a reload.
      setRemoving(false)
    }
  }

  const draggingFiles = (e: React.DragEvent) => Array.from(e.dataTransfer?.types ?? []).includes("Files")

  const shownName = displayName.trim() || profile?.username || "—"
  const busy = uploading || removing
  const saveMessage = saveFailed
    ? m.saveFailed
    : dirty
      ? m.unsaved
      : savedFlash.saved
        ? t("settings.profile.saved")
        : ""

  return (
    <form onSubmit={handleSubmit} className="nsx-screen" data-testid="settings-profile-form">
      <div>
        <h2 className="text-lg font-semibold" style={{ color: "var(--text)" }}>
          {t("settings.profile.title")}
        </h2>
        <p className="mt-1 text-sm" style={{ color: "var(--muted)" }}>
          {t("settings.profile.subtitle")}
        </p>
      </div>

      {/*
        The picture. Before 2026-12-23 this was a 48px circle beside a small "Upload image" button:
        the thing most people open this tab for was the least prominent control on it, with no word
        on what files work. Now the avatar is the control — tap it, or drop a picture on it.
      */}
      <section
        className="nsx-panel"
        data-tone="accent"
        data-testid="settings-profile-photo"
        onDragOver={(e) => {
          if (!draggingFiles(e) || busy) return
          e.preventDefault()
          setDragOver(true)
        }}
        onDragLeave={(e) => {
          if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDragOver(false)
        }}
        onDrop={(e) => {
          if (!draggingFiles(e)) return
          e.preventDefault()
          setDragOver(false)
          const file = e.dataTransfer.files?.[0]
          if (file && !busy) void acceptFile(file)
        }}
      >
        <div className="nsx-profile-hero">
          <button
            type="button"
            className="nsx-avatar-btn"
            aria-label={m.changePhoto}
            title={m.changePhoto}
            disabled={busy}
            data-drag={dragOver ? "true" : undefined}
            data-busy={uploading ? "true" : undefined}
            onClick={() => fileInputRef.current?.click()}
            data-testid="settings-profile-avatar-button"
          >
            <ProfileImagePreviewController
              previewObjectUrl={previewObjectUrl}
              profileImageUrl={avatarSelectionTouched ? null : savedPhotoUrl}
              avatarPreset={avatarPreset}
              displayName={displayName.trim() || null}
              username={profile?.username}
              size="lg"
              className="nsx-avatar-face"
            />
            <span className="nsx-avatar-badge" aria-hidden="true">
              <Camera />
            </span>
            <span className="nsx-avatar-overlay" aria-hidden="true">
              {uploading ? t("settings.profile.uploading") : m.dropHere}
            </span>
          </button>

          <div className="nsx-profile-id">
            <div>
              <p className="nsx-profile-name" data-testid="settings-profile-name">{shownName}</p>
              <p className="nsx-profile-handle">
                <b>@{profile?.username ?? "—"}</b> · {m.usernameFixed}
              </p>
            </div>
            <input
              ref={fileInputRef}
              type="file"
              accept={PROFILE_IMAGE_ACCEPT_ATTRIBUTE}
              className="hidden"
              onChange={handleFileChange}
              data-testid="settings-profile-file-input"
            />
            <AvatarCropDialog
              file={cropFile}
              open={cropFile !== null}
              busy={uploading}
              errorMessage={photoMessage?.tone === "error" ? photoMessage.text : null}
              onCancel={() => setCropFile(null)}
              onConfirm={handleCropConfirm}
            />
            <div className="nsx-actions">
              <button
                type="button"
                disabled={busy}
                onClick={() => fileInputRef.current?.click()}
                className="ns-btn-ghost"
              >
                <Upload aria-hidden="true" />
                {uploading
                  ? t("settings.profile.uploading")
                  : savedPhotoUrl
                    ? m.replacePhoto
                    : m.uploadPhoto}
              </button>
              {savedPhotoUrl ? (
                <button
                  type="button"
                  disabled={busy}
                  onClick={handleRemoveImage}
                  className="nsx-btn-danger"
                  data-testid="settings-profile-remove-photo"
                >
                  <Trash2 aria-hidden="true" />
                  {removing ? m.removing : m.removePhoto}
                </button>
              ) : null}
            </div>
            <p className="nsx-hint">
              {m.photoHint(MAX_PROFILE_IMAGE_MB)} <span className="nsx-drag-hint">{m.dragHint}</span>
            </p>
            <p
              className="nsx-msg"
              data-tone={photoMessage?.tone}
              role={photoMessage?.tone === "error" ? "alert" : "status"}
              aria-live="polite"
              data-testid="settings-profile-photo-message"
            >
              {photoMessage?.text ?? ""}
            </p>
          </div>

          <div className="nsx-profile-presets">
            <p className="nsx-eyebrow" id="settings-profile-presets-label">{m.pickAvatar}</p>
            {savedPhotoUrl && !avatarSelectionTouched ? (
              <p className="nsx-hint" style={{ marginTop: 4 }}>{m.pickAvatarReplaces}</p>
            ) : null}
            <div className="nsx-preset-grid" role="group" aria-labelledby="settings-profile-presets-label">
              <button
                type="button"
                onClick={() => pickPreset(null)}
                aria-pressed={!photoShowing && avatarPreset == null}
                className="nsx-preset"
                title={t("settings.profile.useInitialTitle")}
              >
                {t("settings.profile.initialAvatar")}
              </button>
              {AVATAR_PRESETS.map((id) => {
                const label = tOr(t, AVATAR_PRESET_LABEL_KEYS[id], AVATAR_PRESET_LABELS[id])
                return (
                  <button
                    key={id}
                    type="button"
                    onClick={() => pickPreset(id)}
                    aria-pressed={!photoShowing && avatarPreset === id}
                    aria-label={label}
                    className="nsx-preset"
                    title={label}
                  >
                    <span className="nsx-preset-emoji" aria-hidden="true">{AVATAR_PRESET_EMOJI[id]}</span>
                  </button>
                )
              })}
            </div>
          </div>
        </div>
      </section>

      <div className="nsx-cols">
        <section className="nsx-panel">
          <h3 className="nsx-panel-title">{m.aboutTitle}</h3>
          <p className="nsx-panel-desc">{m.aboutDesc}</p>

          <div className="nsx-panel-body">
            <div className="nsx-field">
              <div className="nsx-field-head">
                <label htmlFor="settings-profile-display-name" className="nsx-eyebrow">
                  {t("settings.profile.displayName")}
                </label>
                <span
                  className="nsx-count"
                  data-near={displayName.length >= MAX_DISPLAY_NAME_LENGTH - 5 ? "true" : undefined}
                >
                  {displayName.length}/{MAX_DISPLAY_NAME_LENGTH}
                </span>
              </div>
              <input
                id="settings-profile-display-name"
                type="text"
                maxLength={MAX_DISPLAY_NAME_LENGTH}
                value={displayName}
                onChange={(e) => {
                  touch()
                  setDisplayName(e.target.value)
                }}
                className="nsx-input"
                placeholder={t("settings.profile.displayNamePlaceholder")}
                autoComplete="nickname"
              />
              <p className="nsx-hint" style={{ marginTop: 6 }}>{m.displayNameHint}</p>
            </div>

            {/*
              Bio and sports. The hub card promises "Display name, avatar, bio and preferred sports" and
              its completion meter nudges "Next: add a bio." / "Next: pick your sports." — but until
              2026-10-02 neither field was editable anywhere in Settings, so those nudges led nowhere.
            */}
            <div className="nsx-field">
              <div className="nsx-field-head">
                <label htmlFor="settings-profile-bio" className="nsx-eyebrow">
                  {t("settings.profile.bio")}
                </label>
                <span className="nsx-count" data-near={bio.length >= BIO_MAX - 20 ? "true" : undefined}>
                  {bio.length}/{BIO_MAX}
                </span>
              </div>
              <textarea
                id="settings-profile-bio"
                value={bio}
                maxLength={BIO_MAX}
                rows={3}
                onChange={(e) => {
                  touch()
                  setBio(e.target.value)
                }}
                className="nsx-input"
                placeholder={t("settings.profile.bioPlaceholder")}
                data-testid="settings-profile-bio"
              />
            </div>

            <div className="nsx-field">
              <div className="nsx-field-head">
                <span className="nsx-eyebrow" id="settings-profile-sports-label">
                  {t("settings.profile.sports")}
                </span>
              </div>
              <div className="nsx-chips" role="group" aria-labelledby="settings-profile-sports-label">
                {SUPPORTED_SPORTS.map((sport) => {
                  const on = sports.includes(sport)
                  return (
                    <button
                      key={sport}
                      type="button"
                      onClick={() => toggleSport(sport)}
                      aria-pressed={on}
                      className="nsx-chip"
                      data-testid={`settings-profile-sport-${sport}`}
                    >
                      {on ? <Check className="ns-chip-check" aria-hidden="true" /> : null}
                      {sport}
                    </button>
                  )
                })}
              </div>
              <p className="nsx-hint" style={{ marginTop: 8 }}>
                {t("settings.profile.sportsHint")}
              </p>
            </div>
          </div>
        </section>

        <section className="nsx-panel" aria-label={m.previewTitle} data-testid="settings-profile-preview">
          <h3 className="nsx-panel-title">{m.previewTitle}</h3>
          <p className="nsx-panel-desc">{m.previewDesc}</p>
          <div className="nsx-preview-card">
            <ProfileImagePreviewController
              previewObjectUrl={previewObjectUrl}
              profileImageUrl={avatarSelectionTouched ? null : savedPhotoUrl}
              avatarPreset={avatarPreset}
              displayName={displayName.trim() || null}
              username={profile?.username}
              size="lg"
              className="nsx-preview-face"
            />
            <div>
              <p className="nsx-preview-name">{shownName}</p>
              <p className="nsx-preview-handle">@{profile?.username ?? "—"}</p>
            </div>
            <p className="nsx-preview-bio" data-empty={bio.trim() ? undefined : "true"}>
              {bio.trim() || m.previewNoBio}
            </p>
            {sports.length > 0 ? (
              <div className="nsx-preview-sports">
                {sports.map((sport) => (
                  <span key={sport} className="nsx-pill">{sport}</span>
                ))}
              </div>
            ) : null}
          </div>
          {/* Hidden while there is a draft: following it would throw the unsaved edits away. */}
          {!dirty ? (
            <p style={{ margin: "12px 0 0" }}>
              <Link href="/profile" className="ns-btn-ghost" data-testid="settings-profile-open-profile">
                {m.viewProfile}
                <ExternalLink aria-hidden="true" />
              </Link>
            </p>
          ) : null}
        </section>
      </div>

      {/*
        Sticks to the bottom of the screen while anything is unsaved (nocturne-settings.css
        `.ns-savebar`). Before 2026-12-23 "Save profile" was always enabled at the foot of the page,
        whether or not there was anything to save.
      */}
      <div
        className="ns-savebar"
        data-pinned={dirty || savedFlash.saved || saveFailed ? "true" : undefined}
        data-testid="settings-profile-savebar"
      >
        <p
          className="ns-savebar-msg"
          role="status"
          aria-live="polite"
          data-tone={saveFailed ? "error" : savedFlash.saved && !dirty ? "saved" : undefined}
        >
          {saveMessage}
        </p>
        {dirty ? (
          <button type="button" onClick={resetDraft} disabled={saving} className="ns-btn-ghost">
            {t("settings.actions.cancelChanges")}
          </button>
        ) : null}
        <button
          type="submit"
          disabled={saving || !dirty}
          className={dirty ? "ns-btn-primary" : "ns-btn-ghost"}
          data-testid="settings-profile-save"
        >
          {saving ? t("settings.actions.saving") : t("settings.profile.save")}
        </button>
      </div>
    </form>
  )
}
