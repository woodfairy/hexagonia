import { useState, type FormEvent, type JSX } from "react";
import {
  USERNAME_MAX_LENGTH,
  USERNAME_MIN_LENGTH,
  type ErrorDescriptor
} from "@hexagonia/shared";
import {
  CameraIcon,
  CloseIcon,
  CompassIcon,
  GlobeIcon,
  ShieldIcon,
  SoundOffIcon,
  SoundOnIcon,
  WarningIcon
} from "../../art/PieceIcons";
import { playSfx } from "../../audio/soundEngine";
import { MusicPlayerPill } from "../components/MusicPlayerPill";
import { useI18n } from "../../i18n";
import { getRecaptchaRegisterToken } from "../../recaptcha";
import { getRuntimeRecaptchaSiteKey } from "../../runtimeConfig";
import { setShowcaseMode } from "../../state/hudStore";
import { clearSessionError, sessionStore, signIn, signUp } from "../../state/sessionStore";
import { settingsStore, toggleMute } from "../../state/settingsStore";
import { useStore } from "../../state/store";
import { useMediaQuery } from "../useMediaQuery";
import "../styles/screens.css";

type AuthMode = "signIn" | "signUp";

export function TitleScreen(): JSX.Element {
  const { locale, setLocale, t, formatError } = useI18n();
  const loading = useStore(sessionStore, (state) => state.loading);
  const sessionError = useStore(sessionStore, (state) => state.error);
  const muted = useStore(settingsStore, (state) => state.muted);
  const isCompactTitle = useMediaQuery("(max-width: 719px), (max-height: 500px)");

  const [mode, setMode] = useState<AuthMode>("signIn");
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [submittingRecaptcha, setSubmittingRecaptcha] = useState(false);
  const [localError, setLocalError] = useState<ErrorDescriptor | null>(null);

  const recaptchaSiteKey = getRuntimeRecaptchaSiteKey();
  const busy = loading || submittingRecaptcha;
  const displayedError = localError ?? sessionError;

  const switchMode = (nextMode: AuthMode): void => {
    if (nextMode === mode) {
      return;
    }
    playSfx("ui_click");
    setMode(nextMode);
    setLocalError(null);
    clearSessionError();
  };

  const handleLocaleToggle = (): void => {
    playSfx("ui_click");
    setLocale(locale === "de" ? "en" : "de");
  };

  const handleMuteToggle = (): void => {
    toggleMute();
    playSfx("ui_click");
  };

  const handleShowcase = (): void => {
    playSfx("ui_click");
    setShowcaseMode(true);
  };

  const handleSubmit = async (event: FormEvent<HTMLFormElement>): Promise<void> => {
    event.preventDefault();
    if (busy) {
      return;
    }
    setLocalError(null);
    clearSessionError();

    const trimmedUsername = username.trim();
    if (mode === "signIn") {
      try {
        playSfx("ui_click");
        await signIn(trimmedUsername, password);
      } catch {
        playSfx("error");
      }
      return;
    }

    let recaptchaToken: string | undefined;
    if (recaptchaSiteKey) {
      setSubmittingRecaptcha(true);
      try {
        const token = await getRecaptchaRegisterToken();
        if (token) {
          recaptchaToken = token;
        }
      } catch {
        setSubmittingRecaptcha(false);
        setLocalError({ errorCode: "auth.recaptcha_verification_failed" });
        playSfx("error");
        return;
      }
      setSubmittingRecaptcha(false);
    }

    try {
      playSfx("ui_click");
      await signUp({
        username: trimmedUsername,
        password,
        ...(recaptchaToken ? { recaptchaToken } : {})
      });
    } catch {
      playSfx("error");
    }
  };

  return (
    <div className="hex-screen-layer hex-title-screen">
      <div className="hex-title-utility">
        <MusicPlayerPill compact={isCompactTitle} />

        <button
          type="button"
          className="hex-btn-wood hex-interactive"
          onClick={handleLocaleToggle}
          aria-label={t("nav.language")}
        >
          <GlobeIcon size={16} />
          <span className="hex-mono">{locale === "de" ? "DE" : "EN"}</span>
        </button>

        <button
          type="button"
          className="hex-btn-wood hex-interactive"
          onClick={handleMuteToggle}
          aria-label={muted ? t("hud.audioUnmute") : t("hud.audioMute")}
          title={muted ? t("hud.audioUnmute") : t("hud.audioMute")}
        >
          {muted ? <SoundOffIcon size={16} /> : <SoundOnIcon size={16} />}
          <span className="hex-hide-mobile">
            {muted ? t("hud.audioUnmute") : t("hud.audioMute")}
          </span>
        </button>

        <button
          type="button"
          className="hex-btn-wood hex-interactive"
          onClick={handleShowcase}
          aria-label="3D Showcase"
          title="3D Showcase"
        >
          <CameraIcon size={16} />
          <span className="hex-hide-mobile">3D Showcase</span>
        </button>
      </div>

      <div className="hex-title-body">
        <section className="hex-wood-panel hex-title-card hex-interactive" aria-label={t("brand.name")}>
          <header className="hex-title-hero">
            <div className="hex-title-crest-row">
              <div className="hex-title-emblem" aria-hidden="true">
                <CompassIcon size={28} />
              </div>
              <div>
                <h1 className="hex-title-heading">{t("brand.name")}</h1>
                <span className="hex-pill hex-pill-brass">{t("brand.edition")}</span>
              </div>
            </div>
            <p className="hex-title-tagline">{t("brand.tagline")}</p>
            <p className="hex-title-subtitle">{t("brand.subtitle")}</p>
          </header>

          <div className="hex-segmented" role="tablist" aria-label={t("auth.signIn")}>
            <button
              type="button"
              role="tab"
              aria-selected={mode === "signIn"}
              className={`hex-segmented-btn${mode === "signIn" ? " is-selected" : ""}`}
              onClick={() => switchMode("signIn")}
            >
              {t("auth.signIn")}
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={mode === "signUp"}
              className={`hex-segmented-btn${mode === "signUp" ? " is-selected" : ""}`}
              onClick={() => switchMode("signUp")}
            >
              {t("auth.signUp")}
            </button>
          </div>

          <form className="hex-parchment-panel hex-auth-ledger" onSubmit={handleSubmit}>
            <h2 className="hex-auth-heading">
              {mode === "signIn" ? t("auth.signInTitle") : t("auth.signUpTitle")}
            </h2>
            <p className="hex-auth-sub">{t("auth.subtitle")}</p>

            {displayedError ? (
              <div className="hex-error-banner-light" role="alert">
                <WarningIcon size={17} />
                <span>{formatError(displayedError)}</span>
                <button
                  type="button"
                  className="hex-error-banner-dismiss"
                  aria-label={t("common.close")}
                  onClick={() => {
                    setLocalError(null);
                    clearSessionError();
                  }}
                >
                  <CloseIcon size={14} />
                </button>
              </div>
            ) : null}

            <label className="hex-field">
              <span className="hex-field-label">{t("auth.username")}</span>
              <input
                type="text"
                className="hex-input"
                value={username}
                onChange={(event) => setUsername(event.target.value)}
                placeholder={t("auth.usernamePlaceholder")}
                minLength={USERNAME_MIN_LENGTH}
                maxLength={USERNAME_MAX_LENGTH}
                autoComplete="username"
                required
                disabled={busy}
              />
              {mode === "signUp" ? (
                <span className="hex-field-hint">{t("auth.usernameHint")}</span>
              ) : null}
            </label>

            <label className="hex-field">
              <span className="hex-field-label">{t("auth.password")}</span>
              <input
                type="password"
                className="hex-input"
                value={password}
                onChange={(event) => setPassword(event.target.value)}
                placeholder={t("auth.passwordPlaceholder")}
                minLength={8}
                maxLength={128}
                autoComplete={mode === "signIn" ? "current-password" : "new-password"}
                required
                disabled={busy}
              />
              {mode === "signUp" ? (
                <span className="hex-field-hint">{t("auth.passwordHint")}</span>
              ) : null}
            </label>

            {mode === "signUp" && recaptchaSiteKey ? (
              <div className="hex-auth-recaptcha">
                <ShieldIcon size={15} />
                <span>{t("auth.recaptchaHint")}</span>
              </div>
            ) : null}

            <button
              type="submit"
              className="hex-btn-brass"
              disabled={busy || username.trim().length < USERNAME_MIN_LENGTH || password.length < 8}
            >
              {busy
                ? mode === "signIn"
                  ? t("auth.signingIn")
                  : t("auth.signingUp")
                : mode === "signIn"
                  ? t("auth.submitSignIn")
                  : t("auth.submitSignUp")}
            </button>

            <button
              type="button"
              className="hex-auth-switch"
              onClick={() => switchMode(mode === "signIn" ? "signUp" : "signIn")}
            >
              {mode === "signIn" ? t("auth.switchToSignUp") : t("auth.switchToSignIn")}
            </button>
          </form>
        </section>
      </div>
    </div>
  );
}
