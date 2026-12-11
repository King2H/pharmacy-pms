import type { ShiftStatus } from '@pms/shared';

/** Who reads or works a shift: the user, and whether they may close anyone's (day.close) or read all (reports.all). */
export interface ShiftViewer {
  userId: string;
  /** day.close: closes and pays in or out on anyone's shift, keeps the drawers. */
  managesShifts: boolean;
  /** day.close or reports.all: reads every shift of the branch, with its expected cash. */
  readsAll: boolean;
}

/** Whether the viewer may see this shift at all: their own, or every shift with day.close or reports.all. */
export function maySee(viewer: ShiftViewer, shift: { userId: string }): boolean {
  return viewer.readsAll || shift.userId === viewer.userId;
}

/** Whether the viewer may pay in, pay out or close this shift: their own, or anyone's with day.close. */
export function mayWork(viewer: ShiftViewer, shift: { userId: string }): boolean {
  return viewer.managesShifts || shift.userId === viewer.userId;
}

/**
 * The count is blind: while a shift is open, the cashier does not see what the drawer should hold (nor the cash
 * sales it follows from). A manager or auditor does, and everyone once the shift is closed.
 */
export function showsExpected(viewer: ShiftViewer, shift: { status: ShiftStatus }): boolean {
  return shift.status === 'closed' || viewer.readsAll;
}
