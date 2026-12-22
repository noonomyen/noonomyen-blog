import { app } from "./app";
import { closeSearchService } from "./search";

const DEFAULT_PORT = process.env.NODE_ENV === "production" ? "80" : "4321";
const PORT = Number.parseInt(process.env.PORT ?? DEFAULT_PORT, 10);

app.listen(PORT, () => {
	console.log(`Server running at http://${app.server?.hostname}:${PORT}`);
	console.log(`Node environment: ${process.env.NODE_ENV}`);
	console.log(`Routes: ${app.routes.length}`);
});

// Handle signals for prompt and graceful shutdown
const handleShutdown = () => {
	console.log("\nShutdown signal received. Stopping server...");
	app
		.stop()
		.then(() => {
			closeSearchService();
			console.log("Server stopped successfully.");
			process.exit(0);
		})
		.catch((error) => {
			closeSearchService();
			console.error("Failed to stop server cleanly:", error);
			process.exit(1);
		});
};

process.on("SIGINT", handleShutdown);
process.on("SIGTERM", handleShutdown);
