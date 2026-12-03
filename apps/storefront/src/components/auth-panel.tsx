import { Link } from "@teyik0/furin/link";
import type { ReactNode } from "react";

const PERKS = [
  "Suivi de vos commandes",
  "Paiement plus rapide",
  "Accès anticipé aux coffrets",
];

export function AuthPanel({
  children,
  tab,
  title = (
    <>
      Votre carnet <em>d’épices.</em>
    </>
  ),
}: {
  children: ReactNode;
  tab?: "/connexion" | "/inscription";
  title?: ReactNode;
}) {
  return (
    <>
      <div className="pitch">
        <p className="mono dim">Compte client</p>
        <h1>{title}</h1>
        <ol className="perks mono">
          {PERKS.map((perk) => (
            <li key={perk}>{perk}</li>
          ))}
        </ol>
      </div>
      <div className="panel">
        {tab ? (
          <nav aria-label="Compte" className="tabs mono">
            <Link
              aria-current={tab === "/connexion" ? "page" : undefined}
              to="/connexion"
            >
              Connexion
            </Link>
            <Link
              aria-current={tab === "/inscription" ? "page" : undefined}
              to="/inscription"
            >
              Créer un compte
            </Link>
          </nav>
        ) : null}
        {children}
      </div>
    </>
  );
}
