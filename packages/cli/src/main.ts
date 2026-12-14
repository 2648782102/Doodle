import { startServer } from "@doodle/server";

startServer().catch((error) => {
  console.error(error);
  process.exit(1);
});
