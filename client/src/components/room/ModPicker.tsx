'use client';

// =============================================================================
// ModPicker — the host chooses how chaotic the room is. Vanilla is the
// default; everything else is opt-in, grouped by tier, with one-tap presets.
// =============================================================================

import type { GameStateSnapshot, PowerUpGroup } from '@ras/shared';
import { GameMod, MOD_REGISTRY, SETTINGS_LIMITS } from '@ras/shared';
import type { ModTier } from '@ras/shared';
import { updateSettings } from '@/lib/game-client';

const TIERS: Array<{ tier: ModTier; title: string; blurb: string }> = [
  { tier: 'ADDON_CARD', title: 'Extra cards', blurb: 'New kinds of cards on top of black and white.' },
  { tier: 'SPICE_MOD', title: 'Spice', blurb: 'Small rule twists for every round.' },
  { tier: 'GAME_MODE', title: 'Game modes', blurb: 'Change how the whole game plays.' },
];

const PRESETS: Array<{ name: string; mods: GameMod[] }> = [
  { name: 'Vanilla', mods: [] },
  { name: 'Party chaos', mods: [GameMod.POWERUPS, GameMod.EVENT_CARDS, GameMod.WILD_CARDS] },
  { name: 'High stakes', mods: [GameMod.THE_DOUBLE_DOWN, GameMod.THE_AUCTION, GameMod.SIDE_DECK, GameMod.SURVIVAL_MODE] },
  { name: 'Courtroom drama', mods: [GameMod.DEFENSE_ATTORNEY, GameMod.PEOPLES_COURT, GameMod.UNHINGED_DEBATE, GameMod.VILLAIN_MODE] },
  { name: 'Battle royale', mods: [GameMod.LAST_MAN_STANDING, GameMod.POWERUPS] },
];

const POWERUP_GROUPS: Array<{ group: PowerUpGroup; label: string }> = [
  { group: 'MODIFIER', label: 'Modifiers' },
  { group: 'CHAOS', label: 'Chaos' },
  { group: 'PUNISHMENT', label: 'Punishments' },
];

const sameSet = (a: string[], b: string[]) => a.length === b.length && a.every((x) => b.includes(x));

export function ModPicker({ snap, editable }: { snap: GameStateSnapshot; editable: boolean }) {
  const active = snap.settings.activeMods;
  const on = (m: GameMod) => active.includes(m);
  const toggle = (m: GameMod) =>
    updateSettings({ activeMods: on(m) ? active.filter((x) => x !== m) : [...active, m] });
  const preset = PRESETS.find((p) => sameSet(p.mods, active));
  const groups = snap.settings.enabledPowerUpGroups ?? ['MODIFIER', 'CHAOS', 'PUNISHMENT'];

  return (
    <fieldset className="mt-6" disabled={!editable}>
      <legend className="font-bold">How chaotic?</legend>
      <div className="mt-2 flex flex-wrap gap-2" role="group" aria-label="Presets">
        {PRESETS.map((p) => (
          <button
            key={p.name}
            type="button"
            onClick={() => updateSettings({ activeMods: p.mods })}
            aria-pressed={preset?.name === p.name}
            className={`rounded-lg px-3 py-2 font-semibold disabled:opacity-70 ${
              preset?.name === p.name ? 'bg-sticker text-ink' : 'bg-table text-paper'
            }`}
          >
            {p.name}
          </button>
        ))}
      </div>

      <div className="mt-4 space-y-5">
        {TIERS.map(({ tier, title, blurb }) => (
          <div key={tier}>
            <p className="font-bold">{title}</p>
            <p className="text-sm text-mist">{blurb}</p>
            <ul className="mt-2 grid gap-2 sm:grid-cols-2">
              {Object.values(MOD_REGISTRY)
                .filter((d) => d.tier === tier)
                .map((d) => (
                  <li key={d.mod}>
                    <label
                      className={`flex h-full cursor-pointer gap-3 rounded-xl p-3 ${
                        on(d.mod) ? 'bg-paper text-ink' : 'bg-table'
                      } ${d.comingSoon ? 'cursor-not-allowed opacity-50' : ''}`}
                    >
                      <input
                        type="checkbox"
                        className="mt-1 h-4 w-4 shrink-0 accent-[var(--color-sticker)]"
                        checked={on(d.mod)}
                        disabled={!editable || d.comingSoon}
                        onChange={() => toggle(d.mod)}
                      />
                      <span>
                        <span className="font-bold">
                          <span aria-hidden="true">{d.emoji} </span>
                          {d.name}
                          {d.comingSoon && <span className="font-semibold"> (coming later)</span>}
                        </span>
                        <span className={`block text-sm ${on(d.mod) ? 'text-ink/75' : 'text-mist'}`}>
                          {d.description}
                        </span>
                      </span>
                    </label>
                  </li>
                ))}
            </ul>
          </div>
        ))}
      </div>

      {/* Settings that only matter for some mods */}
      {(on(GameMod.SIDE_DECK) || on(GameMod.DEFENSE_ATTORNEY) || on(GameMod.POWERUPS)) && (
        <div className="mt-5 space-y-3 rounded-xl bg-table p-4">
          {on(GameMod.SIDE_DECK) && (
            <label className="flex items-center gap-3 font-semibold">
              <input
                type="checkbox"
                className="h-4 w-4 accent-[var(--color-sticker)]"
                checked={snap.settings.sideDeckCostsPoint !== false}
                onChange={(e) => updateSettings({ sideDeckCostsPoint: e.target.checked })}
              />
              Side deck pulls cost 1 point
            </label>
          )}
          {on(GameMod.DEFENSE_ATTORNEY) && (
            <label className="flex flex-wrap items-center gap-3 font-semibold">
              Seconds for the defence
              <select
                className="field w-28"
                value={snap.settings.defenseTimerSeconds}
                onChange={(e) => updateSettings({ defenseTimerSeconds: Number(e.target.value) })}
              >
                {[30, 45, 60, 90].map((n) => (
                  <option key={n} value={n}>
                    {n}
                  </option>
                ))}
              </select>
            </label>
          )}
          {on(GameMod.POWERUPS) && (
            <div>
              <p className="font-semibold">Power-up types in the deck</p>
              <div className="mt-1 flex flex-wrap gap-3">
                {POWERUP_GROUPS.map(({ group, label }) => (
                  <label key={group} className="flex items-center gap-2">
                    <input
                      type="checkbox"
                      className="h-4 w-4 accent-[var(--color-sticker)]"
                      checked={groups.includes(group)}
                      onChange={() => {
                        const next = groups.includes(group) ? groups.filter((g) => g !== group) : [...groups, group];
                        if (next.length > 0) updateSettings({ enabledPowerUpGroups: next });
                      }}
                    />
                    {label}
                  </label>
                ))}
              </div>
            </div>
          )}
        </div>
      )}
    </fieldset>
  );
}

/** "First to X points": 0 means off. */
export function PointsToWin({ value, editable }: { value: number; editable: boolean }) {
  const options = [0, 3, 5, 7, 10, 15].filter((n) => n <= SETTINGS_LIMITS.pointsToWin.max);
  return (
    <div>
      <label htmlFor="setting-points" className="mb-1.5 block font-bold">
        First to
      </label>
      <select
        id="setting-points"
        className="field disabled:opacity-70"
        value={value}
        disabled={!editable}
        onChange={(e) => updateSettings({ pointsToWin: Number(e.target.value) })}
      >
        {(options.includes(value) ? options : [...options, value]).map((n) => (
          <option key={n} value={n}>
            {n === 0 ? 'Play all rounds' : `${n} points`}
          </option>
        ))}
      </select>
    </div>
  );
}
