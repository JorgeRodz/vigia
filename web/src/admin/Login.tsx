import { useState } from 'react';
import { confirmSignIn, signIn } from 'aws-amplify/auth';
import { authErrorMessage } from './auth';

type Step = 'credentials' | 'newPassword';

/**
 * Inicio de sesión con SRP (la contraseña nunca viaja en claro).
 * Incluye el paso obligatorio de cambiar la contraseña temporal del primer acceso.
 */
export function Login({ onSignedIn }: { onSignedIn: () => void }) {
  const [step, setStep] = useState<Step>('credentials');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const handleNextStep = (signInStep: string, isSignedIn: boolean) => {
    if (isSignedIn || signInStep === 'DONE') return onSignedIn();
    if (signInStep === 'CONFIRM_SIGN_IN_WITH_NEW_PASSWORD_REQUIRED') {
      setStep('newPassword');
      setError(null);
      return;
    }
    setError('Este paso de inicio de sesión no está soportado en el panel.');
  };

  const submitCredentials = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const { isSignedIn, nextStep } = await signIn({ username: email.trim(), password });
      handleNextStep(nextStep.signInStep, isSignedIn);
    } catch (err) {
      setError(authErrorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const submitNewPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (newPassword !== confirm) {
      setError('Las contraseñas no coinciden.');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const { isSignedIn, nextStep } = await confirmSignIn({ challengeResponse: newPassword });
      handleNextStep(nextStep.signInStep, isSignedIn);
    } catch (err) {
      setError(authErrorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="card auth-card">
      {step === 'credentials' ? (
        <form onSubmit={submitCredentials} noValidate={false}>
          <h1>Iniciar sesión</h1>
          <p className="muted">Acceso solo para administradores de Vigía.</p>
          <label className="field">
            <span>Correo</span>
            <input type="email" autoComplete="username" required value={email} onChange={(e) => setEmail(e.target.value)} />
          </label>
          <label className="field">
            <span>Contraseña</span>
            <input type="password" autoComplete="current-password" required value={password} onChange={(e) => setPassword(e.target.value)} />
          </label>
          {error && <p className="alert" role="alert">{error}</p>}
          <button type="submit" className="btn btn-primary btn-block" disabled={busy}>
            {busy ? 'Entrando…' : 'Entrar'}
          </button>
        </form>
      ) : (
        <form onSubmit={submitNewPassword}>
          <h1>Crea tu contraseña</h1>
          <p className="muted">Es tu primer acceso: reemplaza la contraseña temporal que llegó por correo.</p>
          <label className="field">
            <span>Nueva contraseña</span>
            <input type="password" autoComplete="new-password" required minLength={10} value={newPassword} onChange={(e) => setNewPassword(e.target.value)} />
            <small className="muted">Mínimo 10 caracteres, con mayúsculas, minúsculas y números.</small>
          </label>
          <label className="field">
            <span>Confirmar contraseña</span>
            <input type="password" autoComplete="new-password" required minLength={10} value={confirm} onChange={(e) => setConfirm(e.target.value)} />
          </label>
          {error && <p className="alert" role="alert">{error}</p>}
          <button type="submit" className="btn btn-primary btn-block" disabled={busy}>
            {busy ? 'Guardando…' : 'Guardar y entrar'}
          </button>
        </form>
      )}
    </section>
  );
}
