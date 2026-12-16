import { expect, it } from "vitest";
import { db } from "@/server/db";
import { extendSlots } from "@/server/modules/settings/admin-settings.service";

const DAY = 86_400_000;

it("keeps 21 days of slots open, repeating recent windows, capacity and closed days", async () => {
  // Far future, so slots from the seed and other tests don't interfere.
  const monday = Date.UTC(2099, 0, 5);
  await db.appointmentSlot.deleteMany({ where: { date: { gte: new Date(monday - 30 * DAY) } } });
  // Two weeks, Mon–Sat, one 10:00 window of 3; the last Monday was closed for a holiday.
  for (let d = 0; d < 14; d++) {
    const date = new Date(monday + d * DAY);
    if (date.getUTCDay() === 0) continue;
    await db.appointmentSlot.create({ data: { date, startTime: "10:00", endTime: "12:00", capacity: 3, active: d !== 7 } });
  }

  // Slots ran out weeks ago; the cron runs again on a Monday.
  const now = monday + 35 * DAY;
  expect(await extendSlots(now)).toBe(18);
  const created = await db.appointmentSlot.findMany({ where: { date: { gte: new Date(now) } }, orderBy: { date: "asc" } });
  expect(created[0]).toMatchObject({ date: new Date(now), startTime: "10:00", endTime: "12:00", capacity: 3, active: true });
  expect(created.some((s) => s.date.getUTCDay() === 0)).toBe(false);

  expect(await extendSlots(now)).toBe(0);
  expect(await extendSlots(now + DAY)).toBe(1);
});
