import { Moon, Sun } from "lucide-react";
import { IconButton } from "@/components/ui/IconButton.tsx";
import { Tooltip } from "@/components/ui/Tooltip.tsx";
import { useTheme } from "@/hooks/useTheme.ts";

export function ThemeToggle() {
  const { theme, toggleTheme } = useTheme();
  const nextLabel = theme === "dark" ? "Switch to light theme" : "Switch to dark theme";

  return (
    <Tooltip content={nextLabel} side="bottom">
      <IconButton
        variant="outline"
        size="md"
        onClick={toggleTheme}
        aria-label={nextLabel}
        aria-pressed={theme === "dark"}
        data-testid="theme-toggle"
      >
        {theme === "dark" ? (
          <Sun aria-hidden="true" className="h-4 w-4 text-warning" />
        ) : (
          <Moon aria-hidden="true" className="h-4 w-4 text-intelligence" />
        )}
      </IconButton>
    </Tooltip>
  );
}
