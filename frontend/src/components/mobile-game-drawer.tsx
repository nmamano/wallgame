import { useState } from "react";
import { MessageSquare, Settings2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Drawer, DrawerContent, DrawerTitle } from "@/components/ui/drawer";
import { GameChatPanel, type ChatMessage } from "@/components/game-chat-panel";
import { GameInfoPanel } from "@/components/game-info-panel";
import { isPhoneApp } from "@/lib/on-phone";
import type {
  GameConfiguration,
  Variant,
} from "../../../shared/domain/game-types";
import type { EvalToggleState, EvalDisplayMode } from "@/hooks/use-eval-bar";
import type { PlayerType } from "@/lib/gameViewModel";

type DrawerTab = "chat" | "settings";

interface MobileGameDrawerProps {
  /** A message that the player has not seen. */
  chatTabHighlighted: boolean;
  /** The page counts a message as seen while the chat is open. */
  onChatOpenChange: (isOpen: boolean) => void;

  // Chat props
  chatChannel: "game" | "team" | "audience";
  messages: ChatMessage[];
  chatInput: string;
  onChannelChange: (channel: "game" | "team" | "audience") => void;
  onInputChange: (value: string) => void;
  onSendMessage: (e: React.FormEvent) => void;
  isSpectator: boolean;
  isReplay: boolean;
  isTeamVariant: boolean;
  isSending: boolean;
  isOnlineGame: boolean;

  // Game info props
  config: GameConfiguration | null;
  defaultVariant: Variant;
  defaultTimeControlPreset: string | null | undefined;
  sfxEnabled: boolean;
  onSfxToggle: () => void;
  musicEnabled: boolean;
  onMusicToggle: () => void;
  interactionLocked: boolean;
  isMultiplayerMatch: boolean;
  unsupportedPlayers: PlayerType[];
  placeholderCopy: Partial<Record<PlayerType, string>>;
  evalToggleState: EvalToggleState;
  evalDisplayMode: EvalDisplayMode;
  evalToggleDisabled: boolean;
  evalToggleDisabledReason?: string;
  onEvalToggle: () => void;
  onBestMoveToggle: () => void;
  evalErrorMessage?: string | null;
}

/**
 * Two icons, Chat (not in the phone app) and Settings, and the bottom sheet that they open.
 * Move history navigation is handled by MobileMoveBar instead.
 */
export function MobileGameDrawer(props: MobileGameDrawerProps) {
  const [isOpen, setIsOpen] = useState(false);
  const [activeTab, setActiveTab] = useState<DrawerTab>("chat");

  const openTab = (tab: DrawerTab) => {
    setActiveTab(tab);
    setIsOpen(true);
    props.onChatOpenChange(tab === "chat");
  };

  const hasNews = props.chatTabHighlighted;
  const iconClass = "relative h-11 w-11 -my-0.5 text-muted-foreground";

  return (
    <>
      <div className="flex shrink-0 items-center border-l border-border">
        {!isPhoneApp() && (
          <Button
            variant="ghost"
            size="icon"
            className={hasNews ? `${iconClass} text-primary` : iconClass}
            aria-label={hasNews ? "Chat, new message" : "Chat"}
            aria-haspopup="dialog"
            onClick={() => openTab("chat")}
          >
            <MessageSquare className="w-4 h-4" />
            {hasNews && (
              <span className="absolute right-2 top-2 h-2.5 w-2.5 animate-pulse rounded-full border border-background bg-primary" />
            )}
          </Button>
        )}
        <Button
          variant="ghost"
          size="icon"
          className={iconClass}
          aria-label="Settings"
          aria-haspopup="dialog"
          onClick={() => openTab("settings")}
        >
          <Settings2 className="w-4 h-4" />
        </Button>
      </div>

      {/* Vaul drawer */}
      <Drawer
        open={isOpen}
        onOpenChange={(open) => {
          setIsOpen(open);
          if (!open) props.onChatOpenChange(false);
        }}
      >
        <DrawerContent className="max-h-[70dvh]">
          <DrawerTitle className="sr-only">
            {activeTab === "chat" ? "Chat" : "Settings"}
          </DrawerTitle>

          <div className="flex-1 overflow-y-auto min-h-0">
            {activeTab === "chat" && (
              <GameChatPanel
                chatChannel={props.chatChannel}
                messages={props.messages}
                chatInput={props.chatInput}
                onChannelChange={props.onChannelChange}
                onInputChange={props.onInputChange}
                onSendMessage={props.onSendMessage}
                isSpectator={props.isSpectator}
                isReplay={props.isReplay}
                isTeamVariant={props.isTeamVariant}
                isSending={props.isSending}
                isOnlineGame={props.isOnlineGame}
              />
            )}
            {activeTab === "settings" && (
              <div className="p-3">
                <GameInfoPanel
                  config={props.config}
                  defaultVariant={props.defaultVariant}
                  defaultTimeControlPreset={props.defaultTimeControlPreset}
                  sfxEnabled={props.sfxEnabled}
                  onSfxToggle={props.onSfxToggle}
                  musicEnabled={props.musicEnabled}
                  onMusicToggle={props.onMusicToggle}
                  interactionLocked={props.interactionLocked}
                  isMultiplayerMatch={props.isMultiplayerMatch}
                  unsupportedPlayers={props.unsupportedPlayers}
                  placeholderCopy={props.placeholderCopy}
                  evalToggleState={props.evalToggleState}
                  evalDisplayMode={props.evalDisplayMode}
                  evalToggleDisabled={props.evalToggleDisabled}
                  evalToggleDisabledReason={props.evalToggleDisabledReason}
                  onEvalToggle={props.onEvalToggle}
                  onBestMoveToggle={props.onBestMoveToggle}
                  evalErrorMessage={props.evalErrorMessage}
                />
              </div>
            )}
          </div>
        </DrawerContent>
      </Drawer>
    </>
  );
}
