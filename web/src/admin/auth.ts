import { Amplify } from 'aws-amplify';
import { fetchAuthSession, getCurrentUser, signOut } from 'aws-amplify/auth';
import { cognitoUserPoolsTokenProvider } from 'aws-amplify/auth/cognito';
import { sessionStorage } from 'aws-amplify/utils';

interface PublicConfig {
  region: string;
  userPoolId: string;
  userPoolClientId: string;
}

let configured: Promise<void> | null = null;

/**
 * Lee /config.json (lo genera CDK en el despliegue) y configura Amplify Auth.
 * La sesión vive en sessionStorage: se borra al cerrar la pestaña, lo que acota
 * el tiempo de exposición de los tokens de un panel de administración.
 */
export function configureAuth(): Promise<void> {
  configured ??= (async () => {
    const res = await fetch('/config.json', { cache: 'no-store' });
    if (!res.ok) throw new Error('No se pudo leer la configuración del sitio');
    const cfg = (await res.json()) as PublicConfig;
    Amplify.configure({
      Auth: { Cognito: { userPoolId: cfg.userPoolId, userPoolClientId: cfg.userPoolClientId, loginWith: { email: true } } },
    });
    cognitoUserPoolsTokenProvider.setKeyValueStorage(sessionStorage);
  })();
  return configured;
}

/** Correo del usuario con sesión activa, o null si no hay sesión. */
export async function currentUserEmail(): Promise<string | null> {
  try {
    const user = await getCurrentUser();
    return user.signInDetails?.loginId ?? user.username;
  } catch {
    return null;
  }
}

/** Access token vigente (Amplify lo renueva solo con el refresh token si ya expiró). */
export async function accessToken(): Promise<string> {
  const session = await fetchAuthSession();
  const token = session.tokens?.accessToken?.toString();
  if (!token) throw new SessionExpiredError();
  return token;
}

export class SessionExpiredError extends Error {
  constructor() {
    super('Tu sesión expiró. Vuelve a iniciar sesión.');
  }
}

export async function logout(): Promise<void> {
  await signOut();
}

/** Traduce los errores de Cognito a mensajes claros (sin revelar si el usuario existe). */
export function authErrorMessage(err: unknown): string {
  const name = (err as { name?: string })?.name ?? '';
  switch (name) {
    case 'NotAuthorizedException':
    case 'UserNotFoundException':
      return 'Correo o contraseña incorrectos.';
    case 'InvalidPasswordException':
      return 'La contraseña no cumple la política: mínimo 10 caracteres, con mayúsculas, minúsculas y números.';
    case 'LimitExceededException':
    case 'TooManyRequestsException':
      return 'Demasiados intentos. Espera unos minutos e inténtalo de nuevo.';
    case 'EmptySignInUsername':
    case 'EmptySignInPassword':
      return 'Escribe tu correo y tu contraseña.';
    case 'UserAlreadyAuthenticatedException':
      return 'Ya tienes una sesión iniciada. Recarga la página.';
    default:
      return (err as Error)?.message || 'No se pudo iniciar sesión.';
  }
}
