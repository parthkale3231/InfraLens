import { lazy } from "react";

export const LoginPage = lazy(async () => {
  const mod = await import("@/features/auth/pages/LoginPage.tsx");
  return { default: mod.LoginPage };
});

export const RegisterPage = lazy(async () => {
  const mod = await import("@/features/auth/pages/RegisterPage.tsx");
  return { default: mod.RegisterPage };
});

export const OverviewPage = lazy(async () => {
  const mod = await import("@/features/overview/OverviewPage.tsx");
  return { default: mod.OverviewPage };
});

export const ResourcesPage = lazy(async () => {
  const mod = await import("@/features/resources/ResourcesPage.tsx");
  return { default: mod.ResourcesPage };
});

export const ResourceDetailPage = lazy(async () => {
  const mod = await import("@/features/resources/ResourceDetailPage.tsx");
  return { default: mod.ResourceDetailPage };
});

export const TopologyPage = lazy(async () => {
  const mod = await import("@/features/topology/TopologyPage.tsx");
  return { default: mod.TopologyPage };
});

export const IncidentsPage = lazy(async () => {
  const mod = await import("@/features/incidents/IncidentsPage.tsx");
  return { default: mod.IncidentsPage };
});

export const IncidentDetailPage = lazy(async () => {
  const mod = await import("@/features/incidents/IncidentDetailPage.tsx");
  return { default: mod.IncidentDetailPage };
});

export const RootCausePage = lazy(async () => {
  const mod = await import("@/features/root-cause/RootCausePage.tsx");
  return { default: mod.RootCausePage };
});

export const SimulationsPage = lazy(async () => {
  const mod = await import("@/features/simulations/SimulationsPage.tsx");
  return { default: mod.SimulationsPage };
});

export const SimulationDetailPage = lazy(async () => {
  const mod = await import("@/features/simulations/SimulationDetailPage.tsx");
  return { default: mod.SimulationDetailPage };
});

export const SettingsPage = lazy(async () => {
  const mod = await import("@/features/settings/SettingsPage.tsx");
  return { default: mod.SettingsPage };
});

export const CloudIntegrationsPage = lazy(async () => {
  const mod = await import("@/features/integrations/CloudIntegrationsPage.tsx");
  return { default: mod.CloudIntegrationsPage };
});

export const CostAnalyticsPage = lazy(async () => {
  const mod = await import("@/features/costs/CostAnalyticsPage.tsx");
  return { default: mod.CostAnalyticsPage };
});

export const MonitoringPage = lazy(async () => {
  const mod = await import("@/features/monitoring/MonitoringPage.tsx");
  return { default: mod.MonitoringPage };
});

export const NotFoundPage = lazy(async () => {
  const mod = await import("@/features/errors/NotFoundPage.tsx");
  return { default: mod.NotFoundPage };
});
