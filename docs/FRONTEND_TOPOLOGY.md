# Frontend Interactive Service Topology

This document covers the interactive dependency graph workspace (`/topology`) implemented in `client/src/features/topology/`.

## Directed Graph Semantics

InfraLens uses a strict directed dependency convention throughout backend services and the UI:

- **`A -> B` means resource `A` depends on resource `B`.**
- Impact analysis traverses incoming edges in reverse (`target` failure impacts upstream consumers).

## Canvas & Layout (`TopologyPage.tsx` & `topologyLayout.ts`)

- Built with `@xyflow/react` and automatic layered DAG layout via `@dagrejs/dagre` (`LR` horizontal default or `TB` vertical toggle).
- Manually dragged node coordinates are tracked in component state and preserved across non-structural topology refreshes (such as recorded health changes or simulation overlays). Clicking **Auto Layout** resets manual offsets and fits the graph to viewport.
- Includes environment filtering (`DEVELOPMENT`, `TESTING`, `STAGING`, `PRODUCTION`), jump-to-node selection, minimap, zoom controls, and custom dark/light theme control styling.

## Dependency Creation & Removal

- **Add Dependency Modal (`AddDependencyDialog.tsx`):** Uses paginated searchable `ResourceSelector` controls, automatically scoping target choices to the source resource's environment while enforcing client- and server-side checks for `SELF_DEPENDENCY`, `CROSS_ENVIRONMENT_DEPENDENCY`, `DUPLICATE_DEPENDENCY`, and `CIRCULAR_DEPENDENCY`.
- **Handle Drag Connections:** Dragging from a node handle to another calls `POST /api/v1/resources/:id/dependencies` and surfaces domain errors via toast notifications.
- **Safe Edge Removal:** Selecting an edge reveals an inline **Remove Edge** action gated by `ConfirmDialog`, calling `DELETE /api/v1/resources/:id/dependencies/:dependencyId` without modifying or deleting the underlying resources.

## Node & Blast Radius Inspector (`TopologyInspector.tsx`)

- Selecting a node or visiting `/topology?resourceId=<id>` opens a side panel on `lg+` viewports and a `ResponsiveDrawer` on mobile/tablet (`<1024px`).
- Queries `GET /api/v1/resources/:id/dependencies` and `GET /api/v1/resources/:id/impact`.
- Supports toggling **Highlight Impact** to visually distinguish Failure Origin, Direct Impact (hop 1), Indirect Impact (hop 2+), and dimmed unaffected nodes.
