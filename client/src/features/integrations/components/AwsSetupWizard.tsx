import { awsRoleArnSchema } from "@infralens/shared";
import {
  AlertCircle,
  CheckCircle2,
  Cloud,
  Copy,
  KeyRound,
  Radar,
  ShieldCheck,
} from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { ResponsiveDrawer } from "@/components/common/ResponsiveDrawer.tsx";
import { Badge } from "@/components/ui/Badge.tsx";
import { Button } from "@/components/ui/Button.tsx";
import { Card, CardContent } from "@/components/ui/Card.tsx";
import { Input } from "@/components/ui/Input.tsx";
import { Label } from "@/components/ui/Label.tsx";
import { getFriendlyErrorMessage } from "@/lib/api/errorMessages.ts";
import {
  useCreateCloudConnectionMutation,
  useDiscoverCloudResourcesMutation,
  useVerifyCloudConnectionMutation,
} from "../hooks/useCloudIntegrations.ts";
import type {
  AwsSetupTemplate,
  CloudConnectionDto,
  CloudConnectionVerificationResultDto,
  CloudDiscoveryResultDto,
  CloudIntegrationPublicConfig,
} from "../types/cloud.ts";

export interface AwsSetupWizardProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  config: CloudIntegrationPublicConfig;
  initialConnection?: {
    connection: CloudConnectionDto;
    setupTemplate: AwsSetupTemplate;
  } | null;
  onDiscovered: (connection: CloudConnectionDto, result: CloudDiscoveryResultDto) => void;
}

type WizardStep = 1 | 2 | 3 | 4 | 5;

function AwsSetupWizardContent({
  onOpenChange,
  config,
  initialConnection,
  onDiscovered,
}: Omit<AwsSetupWizardProps, "open">) {
  const createMutation = useCreateCloudConnectionMutation();
  const verifyMutation = useVerifyCloudConnectionMutation();
  const discoverMutation = useDiscoverCloudResourcesMutation();

  const [step, setStep] = useState<WizardStep>(initialConnection ? 2 : 1);
  const [displayName, setDisplayName] = useState(
    initialConnection?.connection.displayName ?? "",
  );
  const [selectedRegions, setSelectedRegions] = useState<string[]>(
    initialConnection?.connection.regions ?? [
      config.allowedRegions[0] ?? config.defaultRegion,
    ],
  );
  const [roleArn, setRoleArn] = useState("");
  const [connection, setConnection] = useState<CloudConnectionDto | null>(
    initialConnection?.connection ?? null,
  );
  const [setupTemplate, setSetupTemplate] = useState<AwsSetupTemplate | null>(
    initialConnection?.setupTemplate ?? null,
  );
  const [verificationResult, setVerificationResult] =
    useState<CloudConnectionVerificationResultDto | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const toggleRegion = (region: string) => {
    setSelectedRegions((prev) =>
      prev.includes(region) ? prev.filter((item) => item !== region) : [...prev, region],
    );
  };

  const handleCopyText = async (label: string, value: string) => {
    try {
      await navigator.clipboard.writeText(value);
      toast.success(`Copied ${label} to clipboard.`, { id: "aws-wizard-copy" });
    } catch {
      toast.error("Unable to access clipboard.");
    }
  };

  const handleCreatePendingConnection = async () => {
    setErrorMessage(null);
    const trimmedName = displayName.trim();
    if (trimmedName.length < 2) {
      setErrorMessage("Connection display name must be at least 2 characters.");
      return;
    }
    if (selectedRegions.length === 0) {
      setErrorMessage("Select at least one allowed AWS region.");
      return;
    }

    try {
      const result = await createMutation.mutateAsync({
        provider: "AWS",
        displayName: trimmedName,
        regions: selectedRegions,
      });
      setConnection(result.connection);
      setSetupTemplate(result.setupTemplate);
      setStep(2);
    } catch (error) {
      setErrorMessage(getFriendlyErrorMessage(error));
    }
  };

  const handleVerifyRoleAccess = async () => {
    if (!connection) {
      return;
    }
    setErrorMessage(null);

    const trimmedArn = roleArn.trim();
    const parsed = awsRoleArnSchema.safeParse(trimmedArn);
    if (!parsed.success) {
      setErrorMessage(
        parsed.error.issues[0]?.message ?? "Enter a valid AWS IAM Role ARN.",
      );
      return;
    }

    try {
      const result = await verifyMutation.mutateAsync({
        connectionId: connection.id,
        payload: { roleArn: parsed.data },
      });
      setConnection(result.connection);
      setVerificationResult(result.verification);
      setStep(4);
      toast.success("AWS IAM role trust and read-only access verified.", {
        id: "aws-connection-verified",
      });
    } catch (error) {
      setErrorMessage(getFriendlyErrorMessage(error));
    }
  };

  const handleRunDiscovery = async () => {
    if (!connection) {
      return;
    }
    setErrorMessage(null);
    try {
      const result = await discoverMutation.mutateAsync({
        connectionId: connection.id,
        payload: { regions: connection.regions },
      });
      onDiscovered(connection, result);
      onOpenChange(false);
    } catch (error) {
      setErrorMessage(getFriendlyErrorMessage(error));
    }
  };

  const stepLabels: readonly string[] = [
    "1. Details & Regions",
    "2. IAM Instructions",
    "3. Role ARN",
    "4. Verify Access",
    "5. Discover",
  ];

  return (
    <ResponsiveDrawer
      open
      onOpenChange={onOpenChange}
      title="Connect AWS Account (Read-Only)"
      description="Establish delegated STS AssumeRole access with a server-generated External ID. Static IAM access keys or secret keys are never requested or stored."
      footer={
        <div className="flex items-center justify-between gap-2">
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={() => onOpenChange(false)}
          >
            Close
          </Button>

          <div className="flex items-center gap-2">
            {step === 1 ? (
              <Button
                type="button"
                size="sm"
                loading={createMutation.isPending}
                onClick={() => void handleCreatePendingConnection()}
              >
                Generate External ID &amp; IAM Policy
              </Button>
            ) : null}
            {step === 2 ? (
              <Button type="button" size="sm" onClick={() => setStep(3)}>
                Continue to Role ARN
              </Button>
            ) : null}
            {step === 3 ? (
              <>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => setStep(2)}
                >
                  Back
                </Button>
                <Button
                  type="button"
                  size="sm"
                  loading={verifyMutation.isPending}
                  onClick={() => void handleVerifyRoleAccess()}
                >
                  Verify Connection
                </Button>
              </>
            ) : null}
            {step === 4 ? (
              <Button type="button" size="sm" onClick={() => setStep(5)}>
                Proceed to Discovery
              </Button>
            ) : null}
            {step === 5 ? (
              <Button
                type="button"
                size="sm"
                loading={discoverMutation.isPending}
                onClick={() => void handleRunDiscovery()}
              >
                <Radar aria-hidden="true" className="h-3.5 w-3.5" />
                Discover Resources
              </Button>
            ) : null}
          </div>
        </div>
      }
    >
      <div className="space-y-4">
        <div
          aria-label="AWS connection setup steps"
          className="flex flex-wrap items-center gap-1.5"
        >
          {stepLabels.map((label, idx) => {
            const index = (idx + 1) as WizardStep;
            const isActive = step === index;
            const isComplete = step > index;
            return (
              <Badge
                key={label}
                variant={isActive ? "primary" : isComplete ? "success" : "neutral"}
              >
                {label}
              </Badge>
            );
          })}
        </div>

        {errorMessage ? (
          <div
            role="alert"
            className="flex items-start gap-2 rounded-lg border border-danger-border bg-danger-soft/50 p-3 text-[12px] text-foreground"
          >
            <AlertCircle
              aria-hidden="true"
              className="mt-0.5 h-4 w-4 shrink-0 text-danger"
            />
            <span>{errorMessage}</span>
          </div>
        ) : null}

        {step === 1 ? (
          <div className="space-y-4">
            <div>
              <Label htmlFor="aws-connection-name">Connection Display Name</Label>
              <Input
                id="aws-connection-name"
                value={displayName}
                onChange={(event) => setDisplayName(event.target.value)}
                placeholder="e.g. AWS Core Staging"
                className="mt-1.5"
              />
            </div>

            <div>
              <Label>Target AWS Regions</Label>
              <p className="mt-0.5 text-[11px] text-foreground-secondary">
                Allowed by server configuration:{" "}
                <span className="font-mono">{config.allowedRegions.join(", ")}</span>
              </p>
              <div className="mt-2 flex flex-wrap gap-2">
                {config.allowedRegions.map((region) => {
                  const selected = selectedRegions.includes(region);
                  return (
                    <button
                      key={region}
                      type="button"
                      aria-pressed={selected}
                      onClick={() => toggleRegion(region)}
                      className={`cursor-pointer rounded-lg border px-2.5 py-1.5 font-mono text-[12px] transition-colors ${
                        selected
                          ? "border-primary bg-primary-soft text-primary font-medium"
                          : "border-border-subtle bg-elevated text-foreground-secondary hover:text-foreground"
                      }`}
                    >
                      {region}
                    </button>
                  );
                })}
              </div>
            </div>
          </div>
        ) : null}

        {step === 2 && connection && setupTemplate ? (
          <div className="space-y-3 text-[12px]">
            <Card className="border-primary/30 bg-primary-soft/15">
              <CardContent className="space-y-2 p-3.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="flex items-center gap-1.5 font-semibold text-foreground">
                    <KeyRound aria-hidden="true" className="h-3.5 w-3.5 text-primary" />
                    Server-Generated External ID
                  </span>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    className="h-7 px-2 text-[11px]"
                    onClick={() =>
                      void handleCopyText("External ID", connection.externalId)
                    }
                  >
                    <Copy aria-hidden="true" className="h-3 w-3" />
                    Copy External ID
                  </Button>
                </div>
                <code className="block break-all rounded border border-border-subtle bg-surface px-2.5 py-1.5 font-mono text-[11px] text-foreground">
                  {connection.externalId}
                </code>
                <p className="text-[11px] text-foreground-secondary">
                  Backend discovery principal:{" "}
                  <code className="font-mono text-foreground">
                    {setupTemplate.sourcePrincipalArn}
                  </code>
                </p>
              </CardContent>
            </Card>

            <div className="space-y-1.5">
              <div className="flex items-center justify-between">
                <Label>IAM Role Trust Policy Template</Label>
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  className="h-7 px-2 text-[11px]"
                  onClick={() =>
                    void handleCopyText(
                      "Trust Policy JSON",
                      setupTemplate.trustPolicyJson,
                    )
                  }
                >
                  <Copy aria-hidden="true" className="h-3 w-3" />
                  Copy JSON
                </Button>
              </div>
              <pre className="max-h-44 overflow-auto rounded-lg border border-border-subtle bg-elevated p-2.5 font-mono text-[11px] text-foreground">
                {setupTemplate.trustPolicyJson}
              </pre>
            </div>

            <div className="space-y-1.5">
              <div className="flex items-center justify-between">
                <Label>Read-Only Permissions Policy</Label>
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  className="h-7 px-2 text-[11px]"
                  onClick={() =>
                    void handleCopyText(
                      "Read-Only Permissions Policy JSON",
                      setupTemplate.permissionsPolicyJson,
                    )
                  }
                >
                  <Copy aria-hidden="true" className="h-3 w-3" />
                  Copy JSON
                </Button>
              </div>
              <pre className="max-h-36 overflow-auto rounded-lg border border-border-subtle bg-elevated p-2.5 font-mono text-[11px] text-foreground">
                {setupTemplate.permissionsPolicyJson}
              </pre>
            </div>
          </div>
        ) : null}

        {step === 3 && connection ? (
          <div className="space-y-3">
            <div>
              <Label htmlFor="aws-role-arn">Target AWS IAM Role ARN</Label>
              <Input
                id="aws-role-arn"
                value={roleArn}
                onChange={(event) => setRoleArn(event.target.value)}
                placeholder="arn:aws:iam::123456789012:role/InfraLensReadOnlyRole"
                className="mt-1.5 font-mono text-[12px]"
              />
              <p className="mt-1 text-[11px] text-foreground-secondary">
                InfraLens validates this role against the server allowlist before calling
                STS AssumeRole with External ID{" "}
                <code className="font-mono">{connection.externalId}</code>.
              </p>
            </div>
          </div>
        ) : null}

        {step === 4 && verificationResult ? (
          <div className="space-y-3">
            <div className="flex items-center gap-2 rounded-lg border border-success-border bg-success-soft/45 p-3 text-[12px]">
              <ShieldCheck aria-hidden="true" className="h-4 w-4 shrink-0 text-success" />
              <span>
                Verified delegated role access for account{" "}
                <code className="font-mono font-semibold">
                  ****{verificationResult.verifiedAccountId.slice(-4)}
                </code>
                .
              </span>
            </div>

            <div className="space-y-2">
              {verificationResult.serviceChecks.map((check) => (
                <div
                  key={`${check.service}-${check.region}`}
                  className="flex items-start justify-between gap-3 rounded-lg border border-border-subtle bg-elevated/50 px-3 py-2 text-[12px]"
                >
                  <div>
                    <p className="font-medium text-foreground">
                      AWS {check.service} ({check.region})
                    </p>
                    <p className="text-[11px] text-foreground-secondary">
                      {check.message}
                    </p>
                  </div>
                  <Badge
                    variant={
                      check.status === "SUCCEEDED"
                        ? "success"
                        : check.status === "ACCESS_DENIED"
                          ? "danger"
                          : "warning"
                    }
                  >
                    {check.status}
                  </Badge>
                </div>
              ))}
            </div>
          </div>
        ) : null}

        {step === 5 && connection ? (
          <div className="space-y-3 text-[13px]">
            <div className="flex items-start gap-2.5 rounded-lg border border-border-subtle bg-elevated/45 p-3.5">
              <Cloud aria-hidden="true" className="mt-0.5 h-4 w-4 text-primary" />
              <div>
                <p className="font-semibold text-foreground">
                  Ready to discover read-only AWS resources
                </p>
                <p className="mt-1 text-[12px] text-foreground-secondary">
                  Clicking <strong>Discover Resources</strong> inspects non-terminated EC2
                  instances, RDS database instances, and S3 buckets across{" "}
                  <code className="font-mono">{connection.regions.join(", ")}</code>.
                  Nothing is imported until you review the preview and explicitly confirm.
                </p>
              </div>
            </div>
            <div className="flex items-center gap-2 text-[12px] text-foreground-secondary">
              <CheckCircle2 aria-hidden="true" className="h-3.5 w-3.5 text-success" />
              <span>Connection status: {connection.status}</span>
            </div>
          </div>
        ) : null}
      </div>
    </ResponsiveDrawer>
  );
}

export function AwsSetupWizard(props: AwsSetupWizardProps) {
  if (!props.open) {
    return null;
  }

  return (
    <AwsSetupWizardContent
      key={props.initialConnection?.connection.id ?? "new-aws-wizard"}
      onOpenChange={props.onOpenChange}
      config={props.config}
      initialConnection={props.initialConnection}
      onDiscovered={props.onDiscovered}
    />
  );
}
