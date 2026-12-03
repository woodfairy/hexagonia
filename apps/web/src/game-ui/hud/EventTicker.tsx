import { memo, useMemo, type ReactElement } from "react";
import type { MatchEvent, MatchSnapshot } from "@hexagonia/shared";
import { CloseIcon, WarningIcon } from "../../art/PieceIcons";
import { playSfx } from "../../audio/soundEngine";
import { useI18n } from "../../i18n";
import { dismissMatchError, matchStore } from "../../state/matchStore";
import { useStore } from "../../state/store";

export interface EventTickerProps {
  snapshot: MatchSnapshot;
}

export const EventTicker = memo(function EventTicker({ snapshot }: EventTickerProps): ReactElement {
  const { t, formatEvent, formatError } = useI18n();
  const ticker = useStore(matchStore, (s) => s.ticker);
  const errorNotice = useStore(matchStore, (s) => s.errorNotice);

  const playerNameById = useMemo<Record<string, string>>(() => {
    const map: Record<string, string> = {};
    for (const player of snapshot.players) {
      map[player.id] = player.username;
    }
    return map;
  }, [snapshot.players]);

  const recentEvents: readonly MatchEvent[] = useMemo(() => {
    if (ticker.length > 0) {
      return ticker.slice(0, 3).map((item) => item.event);
    }
    if (snapshot.eventLog.length === 0) {
      return [];
    }
    return [...snapshot.eventLog.slice(-3)].reverse();
  }, [ticker, snapshot.eventLog]);

  return (
    <>
      {/* Compact 3-line Parchment Event Ticker (bottom-left) */}
      {recentEvents.length > 0 ? (
        <div
          className="hex-ticker-wrap"
          role="log"
          aria-live="polite"
          aria-label={t("hud.tickerTitle")}
        >
          {recentEvents.map((event, idx) => {
            const text = formatEvent(event, playerNameById);
            if (!text) {
              return null;
            }
            const ageClass = idx === 1 ? " is-age-1" : idx >= 2 ? " is-age-2" : "";
            return (
              <div key={event.id} className={`hex-ticker-item${ageClass}`}>
                {text}
              </div>
            );
          })}
        </div>
      ) : null}

      {/* Floating Dismissible Error Toast Banner */}
      {errorNotice ? (
        <div className="hex-error-toast" role="alert">
          <WarningIcon size={18} style={{ flexShrink: 0 }} />
          <span style={{ flex: 1 }}>{formatError(errorNotice)}</span>
          <button
            type="button"
            className="hex-sheet-close"
            style={{ width: 26, height: 26, flexShrink: 0 }}
            onClick={() => {
              playSfx("ui_click");
              dismissMatchError();
            }}
            aria-label={t("common.close")}
          >
            <CloseIcon size={14} />
          </button>
        </div>
      ) : null}
    </>
  );
});
