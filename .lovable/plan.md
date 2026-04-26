

## Replace Cartoon Emojis with Premium Lucide Icons

The modes dropdown currently uses colorful emoji glyphs (⚡ 📚 🔗 📷 📝 ✨) that render as cartoon-style images on most operating systems — feeling childish and inconsistent across platforms. I'll replace them with refined, monochrome **Lucide line icons** that match the rest of the app's icon language (the same family already used for ArrowUp, Plus, Paperclip, etc.).

### Visual direction

- Thin-stroke line icons (1.5–1.75 stroke width), rendered in a small rounded "chip" container
- Each mode gets a subtle accent tint (gradient or soft color wash) so they remain distinguishable without being loud
- Active mode: chip fills with primary gradient + white icon
- Inactive: muted foreground icon on a faint surface tint

### Icon mapping

| Mode | Current | New (Lucide) | Accent |
|---|---|---|---|
| Smart Auto | ⚡ | `Sparkles` (or `Wand2`) | primary violet gradient |
| Deep Learning | 📚 | `BookOpen` | indigo |
| Link Analysis | 🔗 | `Link2` | cyan |
| Photo Analysis | 📷 | `Camera` (thin) or `ImageIcon` | rose |
| Mock Exam | 📝 | `FileText` (or `ClipboardCheck`) | amber |
| Creative | ✨ | `Sparkle` (single) | fuchsia |

### Implementation

1. **`src/components/ScenarioInput.tsx`**
   - Change `ModeConfig` field `emoji: string` → `icon: LucideIcon` and `accent: string` (Tailwind class for the chip background)
   - Import the new icons from `lucide-react`
   - Replace the two render sites:
     - Line 445 (dropdown row): wrap icon in a `h-7 w-7 rounded-lg` chip with `accent` background; render `<Icon className="h-3.5 w-3.5" strokeWidth={1.75} />`
     - Line 492 (selected pill in toolbar): smaller `h-4 w-4` icon, no chip, inherits text color
   - **Fix build error**: add `Loader2` to the existing `lucide-react` import (line 3) — this resolves `TS2304` from the previous edit

2. **No other files affected.** Icon labels and i18n strings stay the same; only the visual glyph changes.

### Result

The dropdown will feel like a professional tool palette (think Linear, Raycast, Notion) instead of a chat app — flat line icons in tinted chips, consistent stroke weight, and platform-independent rendering.

