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

// Forma real de GET /quota/me (quota.py, report()): solo porcentaje de alta velocidad y millones de tokens por modelo.
const team = (over = {}) => ({
  team_id: "t1",
  team_alias: "Equipo Demo",
  period_start: "2026-11-09",
  resets_on: "2026-12-09",
  has_limit: true,
  percent_used: 80,
  models: [
    { model: "deepseek-v4-pro-0813", tokens_millions: 150.5 },
    { model: "glm5.3-flash", tokens_millions: 50 },
  ],
  ...over,
});

describe("MyUsagePage", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    testQueryClient.clear(); // el QueryClient de test es compartido: sin esto un test reutiliza los datos del anterior
    vi.mocked(useAuthorized).mockReturnValue(session() as never);
  });

  it("queries /quota/me with the session and shows the percentage and millions of tokens per model", async () => {
    vi.mocked(apiClient.get).mockResolvedValue({ teams: [team()] });
    renderWithProviders(<MyUsagePage />);

    expect(await screen.findByText("Equipo Demo")).toBeInTheDocument();
    expect(apiClient.get).toHaveBeenCalledWith("/quota/me", { accessToken: "sk-session" });
    expect(screen.getByText(/Casi agotada · 80 %/)).toBeInTheDocument();
    expect(screen.getByText(/Llevas el 80 % de tu alta velocidad/)).toBeInTheDocument();
    expect(screen.getAllByRole("progressbar")).toHaveLength(1);
    expect(screen.getByText("deepseek-v4-pro-0813")).toBeInTheDocument();
    expect(screen.getByText(/150[.,]5 M tokens/)).toBeInTheDocument();
    expect(screen.getByText(/50 M tokens/)).toBeInTheDocument();
    expect(screen.getAllByRole("meter")).toHaveLength(2);
  });

  it("never leaks credits, points, the cap or provider names, in text or in attributes", async () => {
    vi.mocked(apiClient.get).mockResolvedValue({ teams: [team()] });
    const { container } = renderWithProviders(<MyUsagePage />);
    await screen.findByText("Equipo Demo");
    const visible = [container.textContent ?? ""];
    // Recorrer el DOM es la única forma de revisar TODOS los atributos (aria-label, title…), que Testing Library no expone en bloque.
    // eslint-disable-next-line testing-library/no-container, testing-library/no-node-access
    container.querySelectorAll("*").forEach((el) => {
      for (const a of Array.from(el.attributes)) if (a.name !== "class" && a.name !== "style") visible.push(a.value);
    });
    expect(visible.join(" ")).not.toMatch(/crédit|credit|punto|tope|testing|verboo|server|\bnan\b|\b600\b|1\.?200/i);
  });

  it("says normal speed at 100 %, not an error", async () => {
    vi.mocked(apiClient.get).mockResolvedValue({ teams: [team({ percent_used: 100 })] });
    renderWithProviders(<MyUsagePage />);
    expect(await screen.findByText(/Velocidad normal · 100 %/)).toBeInTheDocument();
    expect(screen.getByText(/Tu alta velocidad se agotó/)).toBeInTheDocument();
  });

  it("says high speed with low usage", async () => {
    vi.mocked(apiClient.get).mockResolvedValue({ teams: [team({ percent_used: 5 })] });
    renderWithProviders(<MyUsagePage />);
    expect(await screen.findByText(/Alta velocidad · 5 %/)).toBeInTheDocument();
  });

  it("with no limit it says so in text and draws no bar", async () => {
    vi.mocked(apiClient.get).mockResolvedValue({ teams: [team({ has_limit: false, percent_used: 0 })] });
    renderWithProviders(<MyUsagePage />);
    expect(await screen.findByText(/no tiene un límite de alta velocidad definido/)).toBeInTheDocument();
    expect(screen.queryByRole("progressbar")).not.toBeInTheDocument();
  });

  it("shows '< 0,01' for tiny usage, including a backend value rounded to 0", async () => {
    vi.mocked(apiClient.get).mockResolvedValue({ teams: [team({ models: [{ model: "gemma4", tokens_millions: 0.004 }] })] });
    renderWithProviders(<MyUsagePage />);
    expect(await screen.findByText(/< 0[.,]01 M tokens/)).toBeInTheDocument();
  });

  it("tolerates undefined, NaN and negative values without throwing or printing NaN", async () => {
    vi.mocked(apiClient.get).mockResolvedValue({
      teams: [
        team({
          percent_used: -50,
          models: [
            { model: "a-model", tokens_millions: undefined },
            { model: "b-model", tokens_millions: Number.NaN },
            { model: "c-model", tokens_millions: -3 },
          ],
        }),
      ],
    });
    const { container } = renderWithProviders(<MyUsagePage />);
    expect(await screen.findByText("Equipo Demo")).toBeInTheDocument();
    expect(container).not.toHaveTextContent(/NaN|undefined/);
    screen.getAllByRole("meter").forEach((m) => expect(Number(m.getAttribute("aria-valuenow"))).toBeGreaterThanOrEqual(0));
    expect(Number(screen.getByRole("progressbar").getAttribute("aria-valuenow"))).toBeGreaterThanOrEqual(0);
  });

  it("shows '< 0,01' when the backend rounds a tiny positive usage to 0", async () => {
    vi.mocked(apiClient.get).mockResolvedValue({ teams: [team({ models: [{ model: "gemma4", tokens_millions: 0 }] })] });
    renderWithProviders(<MyUsagePage />);
    expect(await screen.findByText(/< 0[.,]01 M tokens/)).toBeInTheDocument();
  });

  it("does not break when the team has not used any model yet", async () => {
    vi.mocked(apiClient.get).mockResolvedValue({ teams: [team({ percent_used: 0, models: [] })] });
    renderWithProviders(<MyUsagePage />);
    expect(await screen.findByText("Equipo Demo")).toBeInTheDocument();
    expect(screen.queryByRole("meter")).not.toBeInTheDocument();
  });

  it("announces loading with accessible text", () => {
    vi.mocked(apiClient.get).mockReturnValue(new Promise(() => {}));
    renderWithProviders(<MyUsagePage />);
    expect(screen.getByRole("status")).toHaveTextContent("Cargando tu consumo");
  });

  it("explains the 400 (no team) and shows no data", async () => {
    vi.mocked(apiClient.get).mockRejectedValue(new ApiError("sin team", 400, null));
    renderWithProviders(<MyUsagePage />);
    expect(await screen.findByText(/No perteneces a ningún team/)).toBeInTheDocument();
    expect(screen.queryByRole("progressbar")).not.toBeInTheDocument();
  });

  it("shows the status code on other HTTP errors", async () => {
    vi.mocked(apiClient.get).mockRejectedValue(new ApiError("boom", 500, null));
    renderWithProviders(<MyUsagePage />);
    // el hook reintenta una vez los errores 5xx (con espera), así que el mensaje tarda más que en el 400
    expect(await screen.findByText(/error 500/, {}, { timeout: 4000 })).toBeInTheDocument();
    expect(apiClient.get).toHaveBeenCalledTimes(2);
  });

  it("does not query without a session and does not mix data from another user", async () => {
    vi.mocked(useAuthorized).mockReturnValue(session({ accessToken: null, userId: null, isAuthorized: false }) as never);
    renderWithProviders(<MyUsagePage />);
    expect(apiClient.get).not.toHaveBeenCalled();
  });

  it("refetches when the user changes instead of reusing the previous data", async () => {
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
