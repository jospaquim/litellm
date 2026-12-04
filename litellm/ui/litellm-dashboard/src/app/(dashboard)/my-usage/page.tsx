"use client";

/* eslint-disable i18next/no-literal-string -- página propia (fork), solo en español: no forma parte del catálogo i18n de LiteLLM
   y mover sus textos a los locales JSON agranda el parche y los conflictos en cada actualización. */

import { useMyUsage } from "@/app/(dashboard)/hooks/myUsage/useMyUsage";
import type { ModelTokens, TeamQuota } from "@/app/(dashboard)/hooks/myUsage/useMyUsage";
import useAuthorized from "@/app/(dashboard)/hooks/useAuthorized";
import LoadingScreen from "@/components/common_components/LoadingScreen";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { ApiError } from "@/lib/http/client";
import { cn } from "@/lib/cva.config";

// "Alta velocidad" del team en el ciclo (del 9 al 9) y millones de tokens por modelo. Nunca se muestran cifras del tope.

const fmt = (n: number): string => n.toLocaleString("es-PE", { minimumFractionDigits: 0, maximumFractionDigits: 2 });
// El backend puede mandar valores raros (undefined, NaN, negativos): se normalizan para que el render nunca lance ni muestre "NaN".
const safe = (n: unknown): number => (typeof n === "number" && Number.isFinite(n) && n > 0 ? n : 0);
// Solo se listan modelos con consumo > 0; el backend redondea a 3 decimales, así que un consumo mínimo llega como 0: se dice "< 0,01".
const fmtM = (n: unknown): string => (safe(n) < 0.01 ? `< ${fmt(0.01)}` : fmt(safe(n)));

const day = (iso: string): string =>
  new Date(`${iso}T00:00:00`).toLocaleDateString("es-PE", { day: "numeric", month: "long", year: "numeric" });

// El estado se dice con texto además del color; los tonos verde/ámbar/rojo no dependen del tema.
const stateOf = (pct: number) => {
  if (pct >= 100) {
    // Agotar la alta velocidad no es un error: se sigue a velocidad normal. Por eso no se pinta en rojo.
    return { label: "Velocidad normal", badge: "outline" as const, badgeClass: "text-muted-foreground", bar: "bg-muted-foreground" };
  }
  if (pct >= 80) {
    return {
      label: "Casi agotada",
      badge: "outline" as const,
      badgeClass: "border-amber-500/50 text-amber-600 dark:text-amber-400",
      bar: "bg-amber-500",
    };
  }
  return {
    label: "Alta velocidad",
    badge: "outline" as const,
    badgeClass: "border-emerald-500/50 text-emerald-600 dark:text-emerald-400",
    bar: "bg-emerald-500",
  };
};

const errorMessage = (error: unknown): string => {
  if (error instanceof ApiError && error.status === 400) {
    return "No perteneces a ningún team, así que no tienes cuota asignada.";
  }
  if (error instanceof ApiError) {
    return `No se pudo consultar tu consumo (error ${error.status}).`;
  }
  return "No se pudo conectar con el servidor.";
};

function TeamCard({ team }: { team: TeamQuota }) {
  // Sin límite definido no hay porcentaje que mostrar: se dice con texto en vez de una barra vacía.
  const hasLimit = team.has_limit;
  const percent = safe(team.percent_used);
  const st = stateOf(percent);
  const pct = Math.min(percent, 100);
  return (
    <Card size="sm">
      <CardHeader>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <CardTitle>Alta velocidad del ciclo</CardTitle>
          {hasLimit && (
            <Badge variant={st.badge} className={st.badgeClass}>
              {st.label} · {percent.toLocaleString("es-PE")} %
            </Badge>
          )}
        </div>
      </CardHeader>
      <CardContent className="space-y-2">
        {hasLimit ? (
          <>
            <div
              role="progressbar"
              aria-label="Alta velocidad usada del team"
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={Math.round(pct)}
              className="h-2.5 overflow-hidden rounded-full bg-muted"
            >
              <div className={cn("h-full", st.bar)} style={{ width: `${pct}%` }} />
            </div>
            <p className="text-sm text-muted-foreground">
              {percent >= 100
                ? `Tu alta velocidad se agotó. Se renueva el ${day(team.resets_on)}.`
                : `Llevas el ${percent.toLocaleString("es-PE")} % de tu alta velocidad de este ciclo.`}
            </p>
          </>
        ) : (
          <p className="text-sm text-muted-foreground">
            Tu team no tiene un límite de alta velocidad definido.
          </p>
        )}
      </CardContent>
    </Card>
  );
}

function ModelRow({ m, total }: { m: ModelTokens; total: number }) {
  const share = total > 0 ? Math.min((safe(m.tokens_millions) * 100) / total, 100) : 0;   // solo el largo de la barra: no se muestra
  return (
    <li className="space-y-1">
      <div className="flex items-baseline justify-between gap-2 text-sm">
        <span className="font-medium text-foreground">{m.model}</span>
        <span className="text-muted-foreground">
          {fmtM(m.tokens_millions)} M tokens
        </span>
      </div>
      <div
        role="meter"
        aria-label={`Participación de ${m.model}`}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={Math.round(share)}
        className="h-1.5 overflow-hidden rounded-full bg-muted"
      >
        <div className="h-full bg-primary/60" style={{ width: `${share}%` }} />
      </div>
    </li>
  );
}

export default function MyUsagePage() {
  const { accessToken, userId, isLoading, isAuthorized } = useAuthorized();
  const { data, error, isPending } = useMyUsage(accessToken, userId);

  if (isLoading || !isAuthorized) return <LoadingScreen />;

  const teams = data?.teams ?? [];
  const isEmpty = !isPending && !error && teams.length === 0;
  const showTeams = !error && teams.length > 0;

  return (
    <div className="mx-auto w-full max-w-3xl space-y-6 p-6">
      <div>
        <h1 className="text-xl font-semibold text-foreground">Mi consumo</h1>
        <p className="text-sm text-muted-foreground">Cuánta alta velocidad llevas este ciclo y cuántos millones de tokens usaste por modelo.</p>
      </div>

      {error && (
        <Alert variant="destructive">
          <AlertTitle>No se pudo cargar tu consumo</AlertTitle>
          <AlertDescription>{errorMessage(error)}</AlertDescription>
        </Alert>
      )}

      {isPending && !error && (
        <div role="status" aria-live="polite" className="space-y-3">
          <span className="sr-only">Cargando tu consumo…</span>
          <Skeleton className="h-24 w-full" />
          <Skeleton className="h-24 w-full" />
        </div>
      )}

      {isEmpty && <p className="text-sm text-muted-foreground">No hay consumo para mostrar.</p>}

      {showTeams &&
        teams.map((team) => (
          <section key={team.team_id} className="space-y-3">
            <div>
              <h2 className="font-medium text-foreground">{team.team_alias || team.team_id}</h2>
              <p className="text-sm text-muted-foreground">
                Ciclo desde el {day(team.period_start)}. Se reinicia el {day(team.resets_on)}.
              </p>
            </div>
            <TeamCard team={team} />
            {team.models.length > 0 && (
              <ul aria-label="Consumo por modelo" className="space-y-3">
                {team.models.map((m) => (
                  <ModelRow key={m.model} m={m} total={team.models.reduce((s, x) => s + safe(x.tokens_millions), 0)} />
                ))}
              </ul>
            )}
          </section>
        ))}
    </div>
  );
}
