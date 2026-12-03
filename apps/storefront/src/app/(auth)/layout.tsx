import "./auth.css";
import { defineRoute } from "@teyik0/furin";

export const route = defineRoute("/(auth)")
  .config({ mode: "ssg" })
  .layout(({ children }) => <section className="auth fog">{children}</section>);
