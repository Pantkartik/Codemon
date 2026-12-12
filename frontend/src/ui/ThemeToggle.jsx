import Button from "./Button";
import Icon from "./Icon";
import { applyTheme } from "./theme";
import { useTheme } from "./useTheme";

export default function ThemeToggle() {
  const theme = useTheme();
  const next = theme === "dark" ? "light" : "dark";
  return (
    <Button variant="ghost" size="icon" aria-label={`Switch to ${next} theme`} title={`Switch to ${next} theme`} onClick={() => applyTheme(next)}>
      <Icon name={theme === "dark" ? "sun" : "moon"} />
    </Button>
  );
}
