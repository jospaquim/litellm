import { screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { renderWithProviders, testQueryClient } from "../../../../tests/test-utils";
import MyUsagePage from "./page";
import { apiClient } from "@/components/networking";
import useAuthorized from "@/app/(dashboard)/hooks/useAuthorized";
import { ApiError } from "@/lib/http/client";

vi.mock("@/components/networking", () => ({ apiClient: { get: vi.fn() } }));
vi.mock("@/app/(dashboard)/hooks/useAuthorized", () => ({ default: vi.fn() }));

const session = (over = {}) => ({ accessToken: "sk-session", userId: "ana", isLoading: false, isAuthorized: true, ...over });

// Forma real de GET /quota/me (quota.py, report()): tope de créditos único por team + reparto por modelo.
const team = (over = {}) => ({
  team_id: "t1",
  team_alias: "Equipo Demo",
  period_start: "2026-11-09",
  resets_on: "2026-12-09",
  credits_used: 80,
  credits_limit: 100,
  credits_remaining: 20,
  percent_used: 80,
  models: [
    { model: "deepseek-v4-pro-0813", credits_used: 60, share_percent: 75 },
    { model: "glm5.3-flash", credits_used: 20, share_percent: 25 },
  ],
  ...over,
});

describe("MyUsagePage", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    testQueryClient.clear(); // el QueryClient de test es compartido: sin esto un test reutiliza los datos del anterior
    vi.mocked(useAuthorized).mockReturnValue(session() as never);
  });

  it("consulta /quota/me con la sesión y muestra el tope del team y el reparto por modelo", async () => {
    vi.mocked(apiClient.get).mockResolvedValue({ teams: [team()] });
    renderWithProviders(<MyUsagePage />);

    expect(await screen.findByText("Equipo Demo")).toBeInTheDocument();
    expect(apiClient.get).toHaveBeenCalledWith("/quota/me", { accessToken: "sk-session" });
    expect(screen.getByText(/Cerca del tope · 80 %/)).toBeInTheDocument();
    expect(screen.getByText(/Usados 80 de 100 · te quedan 20/)).toBeInTheDocument();
    expect(screen.getAllByRole("progressbar")).toHaveLength(1);
    expect(screen.getByText("deepseek-v4-pro-0813")).toBeInTheDocument();
    expect(screen.getByText(/60 créditos · 75 % del consumo/)).toBeInTheDocument();
    expect(screen.getAllByRole("meter")).toHaveLength(2);
  });

  it("marca el team como agotado al llegar al 100 %", async () => {
    vi.mocked(apiClient.get).mockResolvedValue({
      teams: [team({ credits_used: 100, credits_remaining: 0, percent_used: 100 })],
    });
    renderWithProviders(<MyUsagePage />);
    expect(await screen.findByText(/Agotado · 100 %/)).toBeInTheDocument();
  });

  it("dice 'Disponible' con poco consumo", async () => {
    vi.mocked(apiClient.get).mockResolvedValue({
      teams: [team({ credits_used: 5, credits_remaining: 95, percent_used: 5 })],
    });
    renderWithProviders(<MyUsagePage />);
    expect(await screen.findByText(/Disponible · 5 %/)).toBeInTheDocument();
  });

  it("sin tope definido lo dice con texto y no dibuja la barra", async () => {
    vi.mocked(apiClient.get).mockResolvedValue({
      teams: [team({ credits_limit: 0, credits_remaining: 0, percent_used: 0 })],
    });
    renderWithProviders(<MyUsagePage />);
    expect(await screen.findByText(/no tiene un tope de créditos definido/)).toBeInTheDocument();
    expect(screen.queryByRole("progressbar")).not.toBeInTheDocument();
  });

  it("no revienta si el team aún no consumió ningún modelo", async () => {
    const valoresSinConsumo = { credits_used: 0, credits_remaining: 100, percent_used: 0, models: [] };
    const sinConsumo = team(valoresSinConsumo);
    vi.mocked(apiClient.get).mockResolvedValue({ teams: [sinConsumo] });
    renderWithProviders(<MyUsagePage />);
    expect(await screen.findByText("Equipo Demo")).toBeInTheDocument();
    expect(screen.queryByRole("meter")).not.toBeInTheDocument();
  });

  it("anuncia la carga con texto accesible", () => {
    vi.mocked(apiClient.get).mockReturnValue(new Promise(() => {}));
    renderWithProviders(<MyUsagePage />);
    expect(screen.getByRole("status")).toHaveTextContent("Cargando tu consumo");
  });

  it("explica el 400 (sin team) y no muestra datos", async () => {
    vi.mocked(apiClient.get).mockRejectedValue(new ApiError("sin team", 400, null));
    renderWithProviders(<MyUsagePage />);
    expect(await screen.findByText(/No perteneces a ningún team/)).toBeInTheDocument();
    expect(screen.queryByRole("progressbar")).not.toBeInTheDocument();
  });

  it("muestra el código en otros errores HTTP", async () => {
    vi.mocked(apiClient.get).mockRejectedValue(new ApiError("boom", 500, null));
    renderWithProviders(<MyUsagePage />);
    // el hook reintenta una vez los errores 5xx (con espera), así que el mensaje tarda más que en el 400
    expect(await screen.findByText(/error 500/, {}, { timeout: 4000 })).toBeInTheDocument();
    expect(apiClient.get).toHaveBeenCalledTimes(2);
  });

  it("no consulta sin sesión y no mezcla datos de otro usuario", async () => {
    vi.mocked(useAuthorized).mockReturnValue(session({ accessToken: null, userId: null, isAuthorized: false }) as never);
    renderWithProviders(<MyUsagePage />);
    expect(apiClient.get).not.toHaveBeenCalled();
  });

  it("al cambiar de usuario pide los datos de nuevo en vez de reutilizar los anteriores", async () => {
    vi.mocked(apiClient.get).mockResolvedValueOnce({ teams: [team({ team_alias: "Equipo de Ana" })] });
    const { rerender } = renderWithProviders(<MyUsagePage />);
    expect(await screen.findByText("Equipo de Ana")).toBeInTheDocument();

    vi.mocked(useAuthorized).mockReturnValue(session({ accessToken: "sk-otro", userId: "beto" }) as never);
    vi.mocked(apiClient.get).mockResolvedValueOnce({ teams: [team({ team_alias: "Equipo de Beto" })] });
    rerender(<MyUsagePage />);
    expect(await screen.findByText("Equipo de Beto")).toBeInTheDocument();
    expect(screen.queryByText("Equipo de Ana")).not.toBeInTheDocument();
  });
});
