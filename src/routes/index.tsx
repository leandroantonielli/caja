import { createFileRoute } from "@tanstack/react-router";
import { CajaApp } from "@/components/caja-app";

export const Route = createFileRoute("/")({ component: CajaApp });
