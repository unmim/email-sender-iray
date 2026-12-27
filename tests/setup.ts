process.env.BETTER_AUTH_SECRET = process.env.BETTER_AUTH_SECRET || "0123456789abcdef".repeat(4);
process.env.BETTER_AUTH_URL = process.env.BETTER_AUTH_URL || "http://localhost:3000";
process.env.ADMIN_EMAIL = process.env.ADMIN_EMAIL || "admin@test.com";
process.env.ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || "test-only-fake-admin-password";
process.env.ADMIN_NAME = process.env.ADMIN_NAME || "Test Admin";
(process.env as Record<string, string>).NODE_ENV = "test";
