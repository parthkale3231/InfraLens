import { zodResolver } from "@hookform/resolvers/zod";
import { resourceIdSchema, type ResourceEnvironment } from "@infralens/shared";
import * as Dialog from "@radix-ui/react-dialog";
import { AlertCircle, ArrowRight, GitBranch, X } from "lucide-react";
import { useState } from "react";
import { useForm, useWatch } from "react-hook-form";
import { toast } from "sonner";
import { z } from "zod";
import { ResourceSelector } from "@/components/common/ResourceSelector.tsx";
import { Button } from "@/components/ui/Button.tsx";
import { IconButton } from "@/components/ui/IconButton.tsx";
import { Label } from "@/components/ui/Label.tsx";
import { useCreateDependencyMutation } from "@/features/resources/hooks/useResources.ts";
import { getFriendlyErrorMessage } from "@/lib/api/errorMessages.ts";

const addDependencyFormSchema = z
  .object({
    sourceResourceId: resourceIdSchema,
    dependencyId: resourceIdSchema,
  })
  .refine((data) => data.sourceResourceId !== data.dependencyId, {
    message: "A resource cannot depend on itself",
    path: ["dependencyId"],
  });

type AddDependencyFormValues = z.infer<typeof addDependencyFormSchema>;

export interface AddDependencyDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  defaultSourceId?: string;
  defaultSourceName?: string;
  defaultEnvironment?: ResourceEnvironment;
}

function AddDependencyDialogContent({
  onOpenChange,
  defaultSourceId = "",
  defaultSourceName,
  defaultEnvironment,
}: Omit<AddDependencyDialogProps, "open">) {
  const createDependencyMutation = useCreateDependencyMutation();
  const [sourceName, setSourceName] = useState(defaultSourceName ?? "");
  const [targetName, setTargetName] = useState("");
  const [sourceEnvironment, setSourceEnvironment] = useState<
    ResourceEnvironment | undefined
  >(defaultEnvironment);
  const [serverError, setServerError] = useState<string | null>(null);

  const form = useForm<AddDependencyFormValues>({
    resolver: zodResolver(addDependencyFormSchema),
    defaultValues: {
      sourceResourceId: defaultSourceId,
      dependencyId: "",
    },
  });

  const sourceId = useWatch({ control: form.control, name: "sourceResourceId" });
  const targetId = useWatch({ control: form.control, name: "dependencyId" });

  const handleSubmit = form.handleSubmit(async (values) => {
    setServerError(null);
    try {
      await createDependencyMutation.mutateAsync({
        sourceResourceId: values.sourceResourceId,
        dependencyId: values.dependencyId,
      });
      toast.success("Dependency edge created.", { id: "dependency-created" });
      onOpenChange(false);
    } catch (error) {
      setServerError(getFriendlyErrorMessage(error));
    }
  });

  return (
    <Dialog.Root open onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-50 bg-black/65 backdrop-blur-[2px]" />
        <Dialog.Content className="fixed left-1/2 top-1/2 z-50 w-[calc(100vw-2rem)] max-w-md -translate-x-1/2 -translate-y-1/2 rounded-xl border border-border bg-surface p-5 text-foreground shadow-2xl focus:outline-none">
          <div className="flex items-start justify-between gap-4">
            <div>
              <Dialog.Title className="flex items-center gap-2 text-[16px] font-semibold">
                <GitBranch aria-hidden="true" className="h-4 w-4 text-primary" />
                Add Dependency Edge
              </Dialog.Title>
              <Dialog.Description className="mt-1 text-[12px] text-foreground-secondary">
                Directed graph semantics: <span className="font-mono">A -&gt; B</span>{" "}
                means <strong>A depends on B</strong> within the same environment.
              </Dialog.Description>
            </div>
            <Dialog.Close asChild>
              <IconButton
                aria-label="Close add dependency dialog"
                size="sm"
                variant="ghost"
              >
                <X aria-hidden="true" className="h-4 w-4" />
              </IconButton>
            </Dialog.Close>
          </div>

          <form onSubmit={(event) => void handleSubmit(event)} className="mt-4 space-y-4">
            <div>
              <Label htmlFor="dep-source-resource">Source Resource (Consumer)</Label>
              <div className="mt-1.5">
                <ResourceSelector
                  id="dep-source-resource"
                  value={sourceId}
                  selectedLabelFallback={sourceName || undefined}
                  placeholder="Select resource that depends on target..."
                  onChange={(id, option) => {
                    form.setValue("sourceResourceId", id, { shouldValidate: true });
                    setSourceName(option?.name ?? "");
                    setSourceEnvironment(option?.environment);
                    if (
                      option?.environment &&
                      sourceEnvironment &&
                      option.environment !== sourceEnvironment
                    ) {
                      form.setValue("dependencyId", "");
                      setTargetName("");
                    }
                  }}
                />
              </div>
              {form.formState.errors.sourceResourceId ? (
                <p className="mt-1 text-[11px] text-danger">
                  {form.formState.errors.sourceResourceId.message}
                </p>
              ) : null}
            </div>

            <div>
              <Label htmlFor="dep-target-resource">
                Target Dependency (Required Service)
              </Label>
              <div className="mt-1.5">
                <ResourceSelector
                  id="dep-target-resource"
                  value={targetId}
                  selectedLabelFallback={targetName || undefined}
                  environment={sourceEnvironment}
                  excludeIds={sourceId ? [sourceId] : []}
                  placeholder={
                    sourceEnvironment
                      ? `Select ${sourceEnvironment.toLowerCase()} dependency...`
                      : "Select dependency target..."
                  }
                  onChange={(id, option) => {
                    form.setValue("dependencyId", id, { shouldValidate: true });
                    setTargetName(option?.name ?? "");
                  }}
                />
              </div>
              {form.formState.errors.dependencyId ? (
                <p className="mt-1 text-[11px] text-danger">
                  {form.formState.errors.dependencyId.message}
                </p>
              ) : null}
            </div>

            {sourceId && targetId ? (
              <div className="rounded-lg border border-border-subtle bg-elevated/50 px-3 py-2 text-[12px]">
                <p className="flex flex-wrap items-center gap-1.5 font-medium text-foreground">
                  <span>{sourceName || sourceId}</span>
                  <ArrowRight aria-hidden="true" className="h-3.5 w-3.5 text-primary" />
                  <span>{targetName || targetId}</span>
                </p>
                <p className="mt-0.5 text-[11px] text-foreground-secondary">
                  {sourceName || "Source"} depends on {targetName || "Target"}. Failure of{" "}
                  {targetName || "Target"} can impact {sourceName || "Source"}.
                </p>
              </div>
            ) : null}

            {serverError ? (
              <div
                role="alert"
                className="flex items-start gap-2 rounded-lg border border-danger-border bg-danger-soft/50 px-3 py-2 text-[12px] text-danger"
              >
                <AlertCircle aria-hidden="true" className="mt-0.5 h-4 w-4 shrink-0" />
                <span>{serverError}</span>
              </div>
            ) : null}

            <div className="flex justify-end gap-2">
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={createDependencyMutation.isPending}
                onClick={() => onOpenChange(false)}
              >
                Cancel
              </Button>
              <Button
                type="submit"
                size="sm"
                loading={createDependencyMutation.isPending}
              >
                Create Dependency
              </Button>
            </div>
          </form>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

export function AddDependencyDialog({
  open,
  onOpenChange,
  defaultSourceId = "",
  defaultSourceName,
  defaultEnvironment,
}: AddDependencyDialogProps) {
  if (!open) {
    return null;
  }

  return (
    <AddDependencyDialogContent
      key={defaultSourceId || "new-dependency"}
      onOpenChange={onOpenChange}
      defaultSourceId={defaultSourceId}
      defaultSourceName={defaultSourceName}
      defaultEnvironment={defaultEnvironment}
    />
  );
}
