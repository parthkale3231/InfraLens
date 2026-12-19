import { zodResolver } from "@hookform/resolvers/zod";
import {
  createResourceSchema,
  MAX_RESOURCE_METADATA_KEYS,
  MAX_RESOURCE_TAGS,
  parseUsdToCents,
  RESOURCE_ENVIRONMENTS,
  RESOURCE_PROVIDERS,
  RESOURCE_STATUSES,
  RESOURCE_TYPES,
  type ResourceEnvironment,
  type ResourceProvider,
  type ResourceStatus,
  type ResourceType,
} from "@infralens/shared";
import { AlertCircle, Plus, Trash2, X } from "lucide-react";
import { useState } from "react";
import { useFieldArray, useForm, useWatch } from "react-hook-form";
import { Link } from "react-router-dom";
import { toast } from "sonner";
import { z } from "zod";
import { ResponsiveDrawer } from "@/components/common/ResponsiveDrawer.tsx";
import { Badge } from "@/components/ui/Badge.tsx";
import { Button } from "@/components/ui/Button.tsx";
import { IconButton } from "@/components/ui/IconButton.tsx";
import { Input } from "@/components/ui/Input.tsx";
import { Label } from "@/components/ui/Label.tsx";
import { Select } from "@/components/ui/Select.tsx";
import { Textarea } from "@/components/ui/Textarea.tsx";
import { getErrorCode, getFriendlyErrorMessage } from "@/lib/api/errorMessages.ts";
import {
  formatEnvironmentLabel,
  formatProviderLabel,
  formatResourceStatusLabel,
  formatResourceTypeLabel,
} from "@/lib/utils/formatters.ts";
import {
  useCreateResourceMutation,
  useUpdateResourceMutation,
} from "../hooks/useResources.ts";
import type { ResourceDto, ResourceMutationPayload } from "../types/resource.ts";
import { ObservedHealthBadge, ProviderStateBadge } from "./ResourceHealthIndicators.tsx";

const SENSITIVE_METADATA_KEY_PATTERN =
  /password|passwd|secret|token|api[-_]?key|access[-_]?key|private[-_]?key|credential|auth|jwt|cookie|session/i;

const resourceFormSchema = z.object({
  name: z
    .string()
    .trim()
    .min(2, "Resource name must be at least 2 characters")
    .max(80, "Resource name must not exceed 80 characters"),
  provider: z.enum(RESOURCE_PROVIDERS),
  type: z.enum(RESOURCE_TYPES),
  environment: z.enum(RESOURCE_ENVIRONMENTS),
  region: z
    .string()
    .trim()
    .min(1, "Region is required")
    .max(50, "Region must not exceed 50 characters"),
  status: z.enum(RESOURCE_STATUSES),
  monthlyCostInput: z
    .string()
    .trim()
    .refine((value) => {
      if (value === "") {
        return true;
      }
      try {
        parseUsdToCents(value);
        return true;
      } catch {
        return false;
      }
    }, "Enter a valid non-negative USD amount with at most 2 decimal places"),
  description: z.string().trim().max(500, "Description must not exceed 500 characters"),
  tags: z
    .array(z.string().trim().min(1).max(30))
    .max(MAX_RESOURCE_TAGS, `At most ${MAX_RESOURCE_TAGS} tags are allowed`),
  metadataEntries: z
    .array(
      z.object({
        key: z.string().trim().max(50, "Metadata key cannot exceed 50 characters"),
        value: z.string().trim().max(200, "Metadata value cannot exceed 200 characters"),
      }),
    )
    .max(
      MAX_RESOURCE_METADATA_KEYS,
      `At most ${MAX_RESOURCE_METADATA_KEYS} metadata entries are allowed`,
    ),
});

type ResourceFormValues = z.infer<typeof resourceFormSchema>;

export interface ResourceFormDrawerProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  resource?: ResourceDto | null;
  onSaved?: (resource: ResourceDto) => void;
}

function ResourceFormDrawerContent({
  onOpenChange,
  resource,
  onSaved,
}: Omit<ResourceFormDrawerProps, "open">) {
  const isEditing = Boolean(resource);
  const isCloudImported = resource?.source === "CLOUD_IMPORT";
  const createMutation = useCreateResourceMutation();
  const updateMutation = useUpdateResourceMutation();

  const [tagDraft, setTagDraft] = useState("");
  const [tagError, setTagError] = useState<string | null>(null);
  const [serverError, setServerError] = useState<string | null>(null);
  const [envBlockedResourceId, setEnvBlockedResourceId] = useState<string | null>(null);

  const form = useForm<ResourceFormValues>({
    resolver: zodResolver(resourceFormSchema),
    defaultValues: resource
      ? {
          name: resource.name,
          provider: resource.provider,
          type: resource.type,
          environment: resource.environment,
          region: resource.region,
          status: resource.status,
          monthlyCostInput: resource.monthlyCostUsd,
          description: resource.description ?? "",
          tags: [...resource.tags],
          metadataEntries: Object.entries(resource.metadata).map(([key, value]) => ({
            key,
            value: String(value),
          })),
        }
      : {
          name: "",
          provider: "AWS",
          type: "API_SERVICE",
          environment: "PRODUCTION",
          region: "us-east-1",
          status: "HEALTHY",
          monthlyCostInput: "0.00",
          description: "",
          tags: [],
          metadataEntries: [],
        },
  });

  const metadataFieldArray = useFieldArray({
    control: form.control,
    name: "metadataEntries",
  });

  const tags = useWatch({
    control: form.control,
    name: "tags",
  });

  const handleAddTag = () => {
    const normalized = tagDraft.trim().toLowerCase();
    if (!normalized) {
      return;
    }
    if (normalized.length > 30) {
      setTagError("Tags cannot exceed 30 characters.");
      return;
    }
    if (tags.includes(normalized)) {
      setTagError(`Tag "${normalized}" is already added.`);
      return;
    }
    if (tags.length >= MAX_RESOURCE_TAGS) {
      setTagError(`Maximum of ${MAX_RESOURCE_TAGS} tags allowed.`);
      return;
    }

    setTagError(null);
    form.setValue("tags", [...tags, normalized], {
      shouldDirty: true,
      shouldValidate: true,
    });
    setTagDraft("");
  };

  const handleRemoveTag = (tagToRemove: string) => {
    setTagError(null);
    form.setValue(
      "tags",
      tags.filter((item) => item !== tagToRemove),
      { shouldDirty: true, shouldValidate: true },
    );
  };

  const isPending = createMutation.isPending || updateMutation.isPending;

  const handleSubmit = form.handleSubmit(async (values) => {
    setServerError(null);
    setEnvBlockedResourceId(null);

    const metadata: Record<string, string> = {};
    for (const entry of values.metadataEntries) {
      const key = entry.key.trim();
      const val = entry.value.trim();
      if (!key && !val) {
        continue;
      }
      if (!key || !val) {
        setServerError("Each metadata entry must include both a key and a value.");
        return;
      }
      if (SENSITIVE_METADATA_KEY_PATTERN.test(key)) {
        setServerError(
          `Metadata key "${key}" appears to hold credentials or secrets, which is not permitted.`,
        );
        return;
      }
      if (Object.prototype.hasOwnProperty.call(metadata, key)) {
        setServerError(`Duplicate metadata key "${key}".`);
        return;
      }
      metadata[key] = val;
    }

    const monthlyCostUsd =
      values.monthlyCostInput === "" ? "0.00" : values.monthlyCostInput;
    const trimmedDescription = values.description.trim();

    const payload: ResourceMutationPayload = {
      name: values.name,
      provider: values.provider,
      type: values.type,
      environment: values.environment,
      region: values.region,
      status: values.status,
      monthlyCostUsd,
      // Send an explicit empty string on PATCH so users can clear stored descriptions.
      ...(isEditing || trimmedDescription.length > 0
        ? { description: trimmedDescription }
        : {}),
      tags: values.tags,
      metadata,
    };

    const sharedCheck = createResourceSchema.safeParse(payload);
    if (!sharedCheck.success) {
      const firstIssue = sharedCheck.error.issues[0];
      setServerError(firstIssue?.message ?? "Invalid resource configuration.");
      return;
    }

    const validatedPayload: ResourceMutationPayload = {
      name: sharedCheck.data.name,
      provider: sharedCheck.data.provider,
      type: sharedCheck.data.type,
      environment: sharedCheck.data.environment,
      region: sharedCheck.data.region,
      status: sharedCheck.data.status,
      monthlyCostUsd: sharedCheck.data.monthlyCostUsd,
      ...(sharedCheck.data.description !== undefined
        ? { description: sharedCheck.data.description }
        : {}),
      tags: sharedCheck.data.tags,
      metadata: sharedCheck.data.metadata,
    };

    try {
      const updatePayload = isCloudImported
        ? {
            name: validatedPayload.name,
            environment: validatedPayload.environment,
            status: validatedPayload.status,
            monthlyCostUsd: validatedPayload.monthlyCostUsd,
            ...(validatedPayload.description !== undefined
              ? { description: validatedPayload.description }
              : {}),
            tags: validatedPayload.tags,
            metadata: validatedPayload.metadata,
          }
        : validatedPayload;

      const saved =
        isEditing && resource
          ? await updateMutation.mutateAsync({
              resourceId: resource.id,
              payload: updatePayload,
            })
          : await createMutation.mutateAsync(validatedPayload);

      toast.success(
        isEditing
          ? `Updated resource "${saved.name}".`
          : `Created resource "${saved.name}".`,
        { id: "resource-saved" },
      );
      onOpenChange(false);
      onSaved?.(saved);
    } catch (error) {
      if (getErrorCode(error) === "ENVIRONMENT_CHANGE_BLOCKED" && resource) {
        setEnvBlockedResourceId(resource.id);
      }
      setServerError(getFriendlyErrorMessage(error));
    }
  });

  return (
    <ResponsiveDrawer
      open
      onOpenChange={onOpenChange}
      title={
        isEditing && resource ? `Edit ${resource.name}` : "Add Infrastructure Resource"
      }
      description={
        isEditing
          ? "Update resource attributes, recorded operational health, and cost allocation."
          : "Register a cloud or on-premises resource in your infrastructure inventory."
      }
      footer={
        <div className="flex justify-end gap-2">
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={isPending}
            onClick={() => onOpenChange(false)}
          >
            Cancel
          </Button>
          <Button type="submit" form="resource-drawer-form" size="sm" loading={isPending}>
            {isEditing ? "Save Changes" : "Create Resource"}
          </Button>
        </div>
      }
    >
      <form
        id="resource-drawer-form"
        onSubmit={(event) => void handleSubmit(event)}
        className="space-y-4"
      >
        <div>
          <Label htmlFor="resource-name">Resource Name</Label>
          <Input
            id="resource-name"
            placeholder="e.g. orders-postgres-primary"
            className="mt-1.5"
            {...form.register("name")}
          />
          {form.formState.errors.name ? (
            <p className="mt-1 text-[11px] text-danger">
              {form.formState.errors.name.message}
            </p>
          ) : null}
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div>
            <Label htmlFor="resource-provider">Provider</Label>
            <Select
              id="resource-provider"
              className="mt-1.5"
              disabled={isCloudImported}
              {...form.register("provider")}
            >
              {RESOURCE_PROVIDERS.map((provider: ResourceProvider) => (
                <option key={provider} value={provider}>
                  {formatProviderLabel(provider)}
                </option>
              ))}
            </Select>
          </div>

          <div>
            <Label htmlFor="resource-type">Resource Type</Label>
            <Select
              id="resource-type"
              className="mt-1.5"
              disabled={isCloudImported}
              {...form.register("type")}
            >
              {RESOURCE_TYPES.map((type: ResourceType) => (
                <option key={type} value={type}>
                  {formatResourceTypeLabel(type)}
                </option>
              ))}
            </Select>
          </div>

          <div>
            <Label htmlFor="resource-environment">Environment</Label>
            <Select
              id="resource-environment"
              className="mt-1.5"
              {...form.register("environment")}
            >
              {RESOURCE_ENVIRONMENTS.map((environment: ResourceEnvironment) => (
                <option key={environment} value={environment}>
                  {formatEnvironmentLabel(environment)}
                </option>
              ))}
            </Select>
          </div>

          <div>
            <Label htmlFor="resource-status">Recorded Health Status (Manual)</Label>
            <Select id="resource-status" className="mt-1.5" {...form.register("status")}>
              {RESOURCE_STATUSES.map((status: ResourceStatus) => (
                <option key={status} value={status}>
                  {formatResourceStatusLabel(status)}
                </option>
              ))}
            </Select>
            <p className="mt-1 text-[11px] text-foreground-secondary">
              Manual assessment preserved across AWS cloud sync and CloudWatch refreshes.
            </p>
            {isCloudImported && resource ? (
              <div className="mt-2 flex flex-wrap items-center gap-1.5 rounded-md border border-border-subtle bg-elevated/45 px-2.5 py-1.5 text-[11px]">
                <span className="text-foreground-secondary">AWS:</span>
                <ProviderStateBadge
                  providerState={resource.providerState}
                  resourceType={resource.type}
                />
                <span className="text-foreground-secondary">· CloudWatch:</span>
                <ObservedHealthBadge
                  resourceType={resource.type}
                  monitoring={resource.monitoring}
                />
              </div>
            ) : null}
          </div>
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div>
            <Label htmlFor="resource-region">Region / Location</Label>
            <Input
              id="resource-region"
              placeholder="e.g. us-east-1"
              className="mt-1.5"
              disabled={isCloudImported}
              {...form.register("region")}
            />
            {isCloudImported ? (
              <p className="mt-1 text-[11px] text-foreground-secondary">
                Provider, type, and region are synced from AWS.
              </p>
            ) : null}
            {form.formState.errors.region ? (
              <p className="mt-1 text-[11px] text-danger">
                {form.formState.errors.region.message}
              </p>
            ) : null}
          </div>

          <div>
            <Label htmlFor="resource-cost">Monthly Cost (USD)</Label>
            <Input
              id="resource-cost"
              type="text"
              inputMode="decimal"
              placeholder="0.00"
              className="mt-1.5 font-mono"
              {...form.register("monthlyCostInput")}
            />
            {form.formState.errors.monthlyCostInput ? (
              <p className="mt-1 text-[11px] text-danger">
                {form.formState.errors.monthlyCostInput.message}
              </p>
            ) : null}
          </div>
        </div>

        <div>
          <Label htmlFor="resource-description">Description (optional)</Label>
          <Textarea
            id="resource-description"
            rows={2}
            placeholder="Operational purpose, service boundary, or notes..."
            className="mt-1.5"
            {...form.register("description")}
          />
          {form.formState.errors.description ? (
            <p className="mt-1 text-[11px] text-danger">
              {form.formState.errors.description.message}
            </p>
          ) : null}
        </div>

        <div>
          <div className="flex items-center justify-between">
            <Label htmlFor="resource-tag-input">Tags</Label>
            <span className="text-[11px] text-muted tabular-nums">
              {tags.length}/{MAX_RESOURCE_TAGS}
            </span>
          </div>
          <div className="mt-1.5 flex gap-2">
            <Input
              id="resource-tag-input"
              value={tagDraft}
              onChange={(event) => {
                setTagDraft(event.target.value);
                if (tagError) {
                  setTagError(null);
                }
              }}
              onKeyDown={(event) => {
                if (event.key === "Enter") {
                  event.preventDefault();
                  handleAddTag();
                }
              }}
              placeholder="e.g. tier-1, payments"
            />
            <Button
              type="button"
              variant="secondary"
              size="sm"
              onClick={handleAddTag}
              disabled={!tagDraft.trim() || tags.length >= MAX_RESOURCE_TAGS}
            >
              Add Tag
            </Button>
          </div>
          {tagError ? <p className="mt-1 text-[11px] text-danger">{tagError}</p> : null}
          {tags.length > 0 ? (
            <div className="mt-2 flex flex-wrap gap-1.5">
              {tags.map((tag) => (
                <Badge key={tag} variant="neutral" className="gap-1 pr-1 font-mono">
                  <span>{tag}</span>
                  <button
                    type="button"
                    onClick={() => handleRemoveTag(tag)}
                    aria-label={`Remove tag ${tag}`}
                    className="rounded p-0.5 hover:bg-surface hover:text-foreground cursor-pointer"
                  >
                    <X aria-hidden="true" className="h-3 w-3" />
                  </button>
                </Badge>
              ))}
            </div>
          ) : null}
        </div>

        <div className="space-y-2 border-t border-border-subtle pt-3">
          <div className="flex items-center justify-between">
            <div>
              <Label>Operational Metadata</Label>
              <p className="text-[11px] text-foreground-secondary">
                Non-secret attributes such as owner team, cluster, or tier (
                {metadataFieldArray.fields.length}/{MAX_RESOURCE_METADATA_KEYS}).
              </p>
            </div>
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={metadataFieldArray.fields.length >= MAX_RESOURCE_METADATA_KEYS}
              onClick={() => metadataFieldArray.append({ key: "", value: "" })}
            >
              <Plus aria-hidden="true" className="h-3.5 w-3.5" />
              Add Field
            </Button>
          </div>

          {metadataFieldArray.fields.map((field, index) => (
            <div key={field.id} className="flex items-start gap-2">
              <Input
                placeholder="Key (e.g. team)"
                aria-label={`Metadata key ${index + 1}`}
                className="font-mono text-[12px]"
                {...form.register(`metadataEntries.${index}.key`)}
              />
              <Input
                placeholder="Value (e.g. checkout)"
                aria-label={`Metadata value ${index + 1}`}
                className="text-[12px]"
                {...form.register(`metadataEntries.${index}.value`)}
              />
              <IconButton
                aria-label={`Remove metadata row ${index + 1}`}
                size="sm"
                variant="ghost"
                onClick={() => metadataFieldArray.remove(index)}
              >
                <Trash2
                  aria-hidden="true"
                  className="h-4 w-4 text-muted hover:text-danger"
                />
              </IconButton>
            </div>
          ))}
        </div>

        {serverError ? (
          <div
            role="alert"
            className="flex flex-col gap-1.5 rounded-lg border border-danger-border bg-danger-soft/50 px-3 py-2 text-[12px] text-danger"
          >
            <div className="flex items-start gap-2">
              <AlertCircle aria-hidden="true" className="mt-0.5 h-4 w-4 shrink-0" />
              <span>{serverError}</span>
            </div>
            {envBlockedResourceId ? (
              <Link
                to={`/topology?resourceId=${envBlockedResourceId}`}
                onClick={() => onOpenChange(false)}
                className="ml-6 font-medium text-primary underline underline-offset-2"
              >
                Inspect dependencies in Topology
              </Link>
            ) : null}
          </div>
        ) : null}
      </form>
    </ResponsiveDrawer>
  );
}

export function ResourceFormDrawer({
  open,
  onOpenChange,
  resource,
  onSaved,
}: ResourceFormDrawerProps) {
  if (!open) {
    return null;
  }

  return (
    <ResourceFormDrawerContent
      key={resource ? `edit-${resource.id}` : "create-resource"}
      onOpenChange={onOpenChange}
      resource={resource}
      onSaved={onSaved}
    />
  );
}
