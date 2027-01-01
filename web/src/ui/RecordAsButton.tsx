import { Button, type ButtonProps } from "@mantine/core";
import type { MouseEventHandler } from "react";

/**
 * 「録る」のボタン。どの番組として録るかが分かるように「番組「A」として録る」と言う（A はジョブの番組の名前。ADR 0047）。
 * 長い名前は省かず、折り返して全部出す。
 */
export function RecordAsButton({
  showName,
  onClick,
  ...props
}: ButtonProps & { showName: string; onClick: MouseEventHandler<HTMLButtonElement> }) {
  return (
    <Button
      {...props}
      onClick={onClick}
      styles={{
        root: { height: "auto", minHeight: "var(--button-height)", maxWidth: "100%", paddingBlock: 6 },
        label: { whiteSpace: "normal", overflowWrap: "anywhere", textAlign: "left", lineHeight: 1.4 },
      }}
    >
      番組「{showName}」として録る
    </Button>
  );
}
