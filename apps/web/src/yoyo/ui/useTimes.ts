import { useClientSettings } from "../../hooks/useSettings";
import { formatDateTimeTimestamp, formatShortTimestamp } from "../../timestampFormat";

/** Times in the format of the user. An unreadable time gives an empty text. */
export function useTimes() {
  const format = useClientSettings((settings) => settings.timestampFormat);
  return {
    /** Only the time for today and the night before, else also the date. `now` is an ISO time. */
    recent: (iso: string, now: string): string => {
      const from = new Date(now);
      from.setDate(from.getDate() - 1);
      from.setHours(18, 0, 0, 0);
      return Date.parse(iso) >= from.getTime()
        ? formatShortTimestamp(iso, format)
        : formatDateTimeTimestamp(iso, format);
    },
    full: (time: string | number): string => {
      const date = new Date(time);
      return Number.isNaN(date.getTime()) || date.getTime() === 0
        ? ""
        : formatDateTimeTimestamp(date.toISOString(), format);
    },
  };
}
