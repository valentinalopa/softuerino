import { requireUser } from "@/lib/auth/session";
import { managedDepartmentNames } from "@/lib/departments";
import { UserLevelBadges } from "@/components/team/UserLevel";
import { ROLE_LABELS, EMPLOYMENT_TYPE_LABELS, type Role, type EmploymentType } from "@/lib/constants";
import { SectionTitle } from "@/components/SectionTitle";
import { ProfileForm } from "@/components/profilo/ProfileForm";
import { PasswordForm } from "@/components/profilo/PasswordForm";
import { isOidcConfigured, isSsoManaged } from "@/lib/auth/oidc";
import type { Metadata } from "next";

export const metadata: Metadata = { title: "Profilo" };

export default async function ProfiloPage() {
  const user = await requireUser();
  const managed = (await managedDepartmentNames([user.id])).get(user.id) ?? [];
  // Con Keycloak la password locale ce l'hanno solo i super admin (emergenza).
  const localPassword = !isOidcConfigured() || user.role === "super_admin";

  return (
    <div className="space-y-6">
      <div>
        <h1>Profilo</h1>
        <p className="text-sm text-muted-foreground">
          Gestisci le tue informazioni personali e la sicurezza dell&apos;account.
        </p>
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <UserLevelBadges role={user.role} departments={managed} />
        </div>
      </div>

      {/* Una colonna di sezioni, come le altre pagine: prima chi sei, poi
          cosa puoi modificare. */}
      <div className="max-w-xl space-y-8">
        <section aria-labelledby="account" className="space-y-3">
          <SectionTitle id="account">Account</SectionTitle>
          <dl className="divide-y divide-border-subtle text-sm">
            <div className="flex justify-between gap-3 py-2">
              <dt className="text-muted-foreground">Ruolo</dt>
              <dd>{ROLE_LABELS[user.role as Role]}</dd>
            </div>
            {managed.length > 0 && (
              <div className="flex justify-between gap-3 py-2">
                <dt className="text-muted-foreground">Responsabile di</dt>
                <dd className="text-right">{managed.join(", ")}</dd>
              </div>
            )}
            <div className="flex justify-between gap-3 py-2">
              <dt className="text-muted-foreground">Tipo di rapporto</dt>
              <dd>{EMPLOYMENT_TYPE_LABELS[user.employmentType as EmploymentType]}</dd>
            </div>
          </dl>
        </section>

        <section aria-labelledby="dati-personali" className="space-y-4">
          <SectionTitle id="dati-personali">Informazioni personali</SectionTitle>
          <ProfileForm user={{ name: user.name, email: user.email }} ssoManaged={isSsoManaged(user)} />
        </section>

        <section aria-labelledby="password" className="space-y-4">
          <SectionTitle id="password">Password</SectionTitle>
          {localPassword ? (
            <PasswordForm />
          ) : (
            <p className="text-sm text-muted-foreground">
              Accedi con l&apos;account aziendale: la password si cambia su Keycloak.
            </p>
          )}
        </section>
      </div>
    </div>
  );
}
