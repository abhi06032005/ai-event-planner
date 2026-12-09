import Image from "next/image";
import { personas, type AgentId } from "./personas";

export function Mascot({agent, size = "small", priority = false}: {agent: AgentId; size?: "small" | "card" | "hero"; priority?: boolean}) {
  const dimensions = {small: 52, card: 108, hero: 256}[size];
  return <Image src={personas[agent].image} alt="" width={dimensions} height={dimensions} priority={priority}
    loading="eager" className={`mascot-art mascot-${size}`} unoptimized draggable={false}/>;
}

