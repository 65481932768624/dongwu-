import { useState } from "react";
import type { FollowUpCard, FollowUpOption } from "@/types/api";

interface Props {
  reply?: string;
  cards: FollowUpCard[];
  disabled: boolean;
  onChoose: (text: string, option?: FollowUpOption, skip?: boolean, slot?: FollowUpCard["target_slot"]) => void;
}

function FollowUp({ card, disabled, onChoose, reply }: Omit<Props,"cards"> & { card: FollowUpCard }) {
  const [text,setText] = useState("");
  return <section className="agent-question">
    <h3>{card.question}</h3>
    {card.reason && card.reason.trim() !== reply?.trim() && <p>{card.reason}</p>}
    <div className="agent-choices">{card.options.map(o =>
      <button type="button" key={o.option_id} disabled={disabled} onClick={() => onChoose(o.prompt_text,o,false,card.target_slot)}>{o.label}</button>)}</div>
    {card.allow_custom_input && <form onSubmit={event => {
      event.preventDefault();
      if (text.trim() && !disabled) onChoose(text.trim(),undefined,false,card.target_slot);
    }}>
      <input aria-label={card.question} className="studio-input" value={text} maxLength={200}
        onChange={event => setText(event.target.value)} placeholder="也可以写下自己的情况" disabled={disabled} />
      <button className="studio-button" type="submit" disabled={!text.trim() || disabled}>补充</button>
    </form>}
  </section>;
}

export function FollowUpCardGroup({ cards, ...props }: Props) {
  if (!cards.length) return null;
  return <div className="agent-followups">
    {cards.slice(0,2).map(card => <FollowUp key={card.card_id} card={card} {...props} />)}
    <button className="text-link text-xs" type="button" disabled={props.disabled}
      onClick={() => props.onChoose("按现有信息给我建议",undefined,true,cards[0].target_slot)}>先按现有信息给建议</button>
  </div>;
}
