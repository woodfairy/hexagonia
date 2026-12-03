import type { AuthUser, ErrorDescriptor, Locale } from "@hexagonia/shared";
import {
  ApiError,
  getCurrentUser,
  login as apiLogin,
  logout as apiLogout,
  register as apiRegister,
  updateCurrentUserLocale
} from "../api";
import { settingsStore, updateSettings } from "./settingsStore";
import { createStore } from "./store";
import { wsClient } from "./wsClient";

export interface SessionState {
  bootstrapped: boolean;
  loading: boolean;
  user: AuthUser | null;
  error: ErrorDescriptor | null;
}

export const sessionStore = createStore<SessionState>({
  bootstrapped: false,
  loading: false,
  user: null,
  error: null
});

function toErrorDescriptor(error: unknown): ErrorDescriptor {
  if (error instanceof ApiError) {
    return error.errorParams
      ? { errorCode: error.errorCode, errorParams: error.errorParams }
      : { errorCode: error.errorCode };
  }
  return { errorCode: "generic.unknown" };
}

export async function bootstrapSession(): Promise<AuthUser | null> {
  sessionStore.setState({ loading: true, error: null });
  try {
    const user = await getCurrentUser();
    updateSettings({ locale: user.locale });
    sessionStore.setState({ user, loading: false, bootstrapped: true, error: null });
    wsClient.connect();
    return user;
  } catch {
    sessionStore.setState({ user: null, loading: false, bootstrapped: true, error: null });
    return null;
  }
}

export async function signIn(username: string, password: string): Promise<AuthUser> {
  sessionStore.setState({ loading: true, error: null });
  try {
    const user = await apiLogin({ username, password });
    updateSettings({ locale: user.locale });
    sessionStore.setState({ user, loading: false, bootstrapped: true, error: null });
    wsClient.connect();
    return user;
  } catch (error) {
    const descriptor = toErrorDescriptor(error);
    sessionStore.setState({ loading: false, error: descriptor });
    throw error;
  }
}

export async function signUp(payload: {
  username: string;
  password: string;
  recaptchaToken?: string;
}): Promise<AuthUser> {
  sessionStore.setState({ loading: true, error: null });
  try {
    const locale = settingsStore.getState().locale;
    const user = await apiRegister({
      username: payload.username,
      password: payload.password,
      locale,
      ...(payload.recaptchaToken ? { recaptchaToken: payload.recaptchaToken } : {})
    });
    updateSettings({ locale: user.locale });
    sessionStore.setState({ user, loading: false, bootstrapped: true, error: null });
    wsClient.connect();
    return user;
  } catch (error) {
    const descriptor = toErrorDescriptor(error);
    sessionStore.setState({ loading: false, error: descriptor });
    throw error;
  }
}

export async function signOut(): Promise<void> {
  try {
    await apiLogout();
  } catch {
    // Clear local session regardless
  }
  wsClient.disconnect();
  sessionStore.setState({ user: null, loading: false, error: null });
}

export async function setLocale(locale: Locale): Promise<void> {
  updateSettings({ locale });
  const user = sessionStore.getState().user;
  if (!user || user.locale === locale) {
    return;
  }
  try {
    const updated = await updateCurrentUserLocale(locale);
    sessionStore.setState({ user: updated });
  } catch {
    // Keep local locale preference even if offline
  }
}

export function clearSessionError(): void {
  sessionStore.setState({ error: null });
}
