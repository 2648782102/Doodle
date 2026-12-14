import type { RepairError } from "@doodle/contracts";

const BOARD_ID_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;

export function isValidBoardId(id: string): boolean {
  return BOARD_ID_PATTERN.test(id);
}

export function invalidBoardIdError(): RepairError {
  return {
    code: "INVALID_BOARD_ID",
    path: "boardId",
    expected: "1-64 letters, digits, underscore or hyphen",
    fix: "use a simple board id such as default or team_board_1",
  };
}
