import { SettingsForm } from '@/components/SettingsForm';
import { useSettings } from '@/hooks/useSettings';

export function SettingsPage() {
  const { settings, update } = useSettings();
  return (
    <section className="max-w-xl space-y-4">
      <h2 className="text-xl font-semibold">Settings</h2>
      <SettingsForm value={settings} onChange={update} />
    </section>
  );
}
