import { Footer, Header } from '../components/Layout';

/** Marcador temporal: el panel con inicio de sesión (Cognito) llega en el siguiente paso. */
export default function AdminApp() {
  return (
    <>
      <Header admin />
      <main className="page">
        <section className="card banner">
          <div>
            <h1>Panel de administración</h1>
            <p className="muted">En construcción.</p>
          </div>
        </section>
      </main>
      <Footer />
    </>
  );
}
