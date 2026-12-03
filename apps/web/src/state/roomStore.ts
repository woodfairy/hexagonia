import type { ErrorDescriptor, RoomDetails, RoomGameConfigPatch } from "@hexagonia/shared";
import {
  ApiError,
  createRoom as apiCreateRoom,
  getMyRooms,
  getRoom,
  getRoomByCode,
  joinRoom as apiJoinRoom,
  kickRoomUser as apiKickRoomUser,
  leaveRoom as apiLeaveRoom,
  setReady as apiSetReady,
  startRoom as apiStartRoom,
  updateRoomSettings as apiUpdateRoomSettings
} from "../api";
import { createStore } from "./store";
import { wsClient } from "./wsClient";

export interface RoomState {
  myRooms: RoomDetails[];
  activeRoom: RoomDetails | null;
  onlineUserIds: string[];
  loading: boolean;
  busy: boolean;
  error: ErrorDescriptor | null;
}

export const roomStore = createStore<RoomState>({
  myRooms: [],
  activeRoom: null,
  onlineUserIds: [],
  loading: false,
  busy: false,
  error: null
});

function toError(error: unknown): ErrorDescriptor {
  if (error instanceof ApiError) {
    return error.errorParams
      ? { errorCode: error.errorCode, errorParams: error.errorParams }
      : { errorCode: error.errorCode };
  }
  return { errorCode: "generic.unknown" };
}

function upsertRoom(list: RoomDetails[], room: RoomDetails): RoomDetails[] {
  const index = list.findIndex((entry) => entry.id === room.id);
  if (index === -1) {
    return [room, ...list];
  }
  const copy = [...list];
  copy[index] = room;
  return copy;
}

wsClient.subscribe((message) => {
  if (message.type === "room.state") {
    const state = roomStore.getState();
    const isActive = state.activeRoom?.id === message.room.id;
    const nextMyRooms =
      message.room.status === "closed"
        ? state.myRooms.filter((entry) => entry.id !== message.room.id)
        : upsertRoom(state.myRooms, message.room);
    roomStore.setState({
      myRooms: nextMyRooms,
      activeRoom: isActive
        ? message.room.status === "closed"
          ? null
          : message.room
        : state.activeRoom
    });
    return;
  }

  if (message.type === "presence.state" && message.roomId) {
    const active = roomStore.getState().activeRoom;
    if (active && active.id === message.roomId) {
      roomStore.setState({ onlineUserIds: message.onlineUserIds });
    }
  }
});

export async function refreshMyRooms(): Promise<RoomDetails[]> {
  roomStore.setState({ loading: true, error: null });
  try {
    const rooms = await getMyRooms();
    roomStore.setState({ myRooms: rooms, loading: false });
    return rooms;
  } catch (error) {
    roomStore.setState({ loading: false, error: toError(error) });
    return [];
  }
}

export async function createAndEnterRoom(): Promise<RoomDetails> {
  roomStore.setState({ busy: true, error: null });
  try {
    const room = await apiCreateRoom();
    roomStore.setState((prev) => ({
      ...prev,
      activeRoom: room,
      myRooms: upsertRoom(prev.myRooms, room),
      onlineUserIds: [],
      busy: false
    }));
    wsClient.subscribeRoom(room.id);
    return room;
  } catch (error) {
    roomStore.setState({ busy: false, error: toError(error) });
    throw error;
  }
}

export async function openRoomById(roomId: string): Promise<RoomDetails> {
  roomStore.setState({ busy: true, error: null });
  try {
    const room = await getRoom(roomId);
    roomStore.setState((prev) => ({
      ...prev,
      activeRoom: room,
      myRooms: upsertRoom(prev.myRooms, room),
      onlineUserIds: [],
      busy: false
    }));
    wsClient.subscribeRoom(room.id);
    return room;
  } catch (error) {
    roomStore.setState({ busy: false, error: toError(error) });
    throw error;
  }
}

export async function joinRoomByCode(code: string): Promise<RoomDetails> {
  const normalized = code.trim().toUpperCase();
  roomStore.setState({ busy: true, error: null });
  try {
    const found = await getRoomByCode(normalized);
    const joined = await apiJoinRoom(found.id);
    roomStore.setState((prev) => ({
      ...prev,
      activeRoom: joined,
      myRooms: upsertRoom(prev.myRooms, joined),
      onlineUserIds: [],
      busy: false
    }));
    wsClient.subscribeRoom(joined.id);
    return joined;
  } catch (error) {
    roomStore.setState({ busy: false, error: toError(error) });
    throw error;
  }
}

export async function joinSeat(roomId: string, seatIndex?: number): Promise<RoomDetails> {
  roomStore.setState({ busy: true, error: null });
  try {
    const room = await apiJoinRoom(roomId, seatIndex);
    roomStore.setState((prev) => ({
      ...prev,
      activeRoom: room,
      myRooms: upsertRoom(prev.myRooms, room),
      busy: false
    }));
    wsClient.subscribeRoom(room.id);
    return room;
  } catch (error) {
    roomStore.setState({ busy: false, error: toError(error) });
    throw error;
  }
}

export async function leaveActiveRoom(): Promise<void> {
  const active = roomStore.getState().activeRoom;
  if (!active) {
    return;
  }
  roomStore.setState({ busy: true, error: null });
  try {
    await apiLeaveRoom(active.id);
  } catch {
    // Still leave client view cleanly
  } finally {
    wsClient.subscribeRoom(null);
    roomStore.setState((prev) => ({
      ...prev,
      activeRoom: null,
      onlineUserIds: [],
      myRooms: prev.myRooms.filter((entry) => entry.id !== active.id),
      busy: false
    }));
  }
}

export async function toggleRoomReady(ready: boolean): Promise<void> {
  const active = roomStore.getState().activeRoom;
  if (!active) {
    return;
  }
  roomStore.setState({ busy: true, error: null });
  try {
    const updated = await apiSetReady(active.id, ready);
    roomStore.setState((prev) => ({
      ...prev,
      activeRoom: updated,
      myRooms: upsertRoom(prev.myRooms, updated),
      busy: false
    }));
  } catch (error) {
    roomStore.setState({ busy: false, error: toError(error) });
  }
}

export async function patchRoomSettings(patch: RoomGameConfigPatch): Promise<void> {
  const active = roomStore.getState().activeRoom;
  if (!active) {
    return;
  }
  roomStore.setState({ busy: true, error: null });
  try {
    const updated = await apiUpdateRoomSettings(active.id, patch);
    roomStore.setState((prev) => ({
      ...prev,
      activeRoom: updated,
      myRooms: upsertRoom(prev.myRooms, updated),
      busy: false
    }));
  } catch (error) {
    roomStore.setState({ busy: false, error: toError(error) });
  }
}

export async function kickPlayer(userId: string): Promise<void> {
  const active = roomStore.getState().activeRoom;
  if (!active) {
    return;
  }
  roomStore.setState({ busy: true, error: null });
  try {
    const updated = await apiKickRoomUser(active.id, userId);
    roomStore.setState((prev) => ({
      ...prev,
      activeRoom: updated,
      myRooms: upsertRoom(prev.myRooms, updated),
      busy: false
    }));
  } catch (error) {
    roomStore.setState({ busy: false, error: toError(error) });
  }
}

export async function launchActiveRoomMatch(): Promise<{ room: RoomDetails; matchId: string }> {
  const active = roomStore.getState().activeRoom;
  if (!active) {
    throw new Error("No active room");
  }
  roomStore.setState({ busy: true, error: null });
  try {
    const result = await apiStartRoom(active.id);
    roomStore.setState((prev) => ({
      ...prev,
      activeRoom: result.room,
      myRooms: upsertRoom(prev.myRooms, result.room),
      busy: false
    }));
    return result;
  } catch (error) {
    roomStore.setState({ busy: false, error: toError(error) });
    throw error;
  }
}

export function leaveRoomView(): void {
  wsClient.subscribeRoom(null);
  roomStore.setState({
    activeRoom: null,
    onlineUserIds: [],
    error: null
  });
}

export function clearRoomState(): void {
  wsClient.subscribeRoom(null);
  roomStore.setState({
    myRooms: [],
    activeRoom: null,
    onlineUserIds: [],
    loading: false,
    busy: false,
    error: null
  });
}

export function clearRoomError(): void {
  roomStore.setState({ error: null });
}
