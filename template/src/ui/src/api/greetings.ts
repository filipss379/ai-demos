import type { Greeting, WhoAmI } from "@/types/greeting";
import { apiClient } from "./client";

export function getWhoAmI(): Promise<WhoAmI> {
  return apiClient.get<WhoAmI>("/api/me");
}

export function getGreetings(): Promise<Greeting[]> {
  return apiClient.get<Greeting[]>("/api/greetings");
}

export function createGreeting(message: string): Promise<Greeting> {
  return apiClient.post<Greeting>("/api/greetings", { message });
}
