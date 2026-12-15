import { ListVideo, Plus, Trash2 } from "lucide-react";
import { FormEvent, useState } from "react";
import { apiFetch } from "../lib/api";
import type { PlaylistSummary } from "../types/api";

interface PlaylistsPageProps {
  playlists: PlaylistSummary[];
  onRefresh: () => void;
  onOpenPlaylist: (playlistId: string) => void;
}

export function PlaylistsPage({
  playlists,
  onRefresh,
  onOpenPlaylist,
}: PlaylistsPageProps) {
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [creating, setCreating] = useState(false);

  const handleCreate = async (e: FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return;
    setCreating(true);
    try {
      await apiFetch("/api/playlists", {
        method: "POST",
        body: JSON.stringify({ name, description }),
      });
      setName("");
      setDescription("");
      onRefresh();
    } finally {
      setCreating(false);
    }
  };

  const handleDelete = async (id: string) => {
    await apiFetch(`/api/playlists/${id}`, { method: "DELETE" });
    onRefresh();
  };

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-lg font-bold tracking-tight">Playlists &amp; Collections</h1>
        <p className="text-xs text-zinc-500">Organize saved videos and audio mixes</p>
      </div>

      <form
        onSubmit={handleCreate}
        className="flex flex-col gap-2.5 rounded-2xl border border-zinc-200 bg-white p-4 sm:flex-row dark:border-zinc-800 dark:bg-zinc-900/50"
      >
        <input
          type="text"
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder="New playlist name..."
          className="flex-1 rounded-xl border border-zinc-300 bg-zinc-50 px-3 py-2 text-xs dark:border-zinc-800 dark:bg-zinc-950"
        />
        <input
          type="text"
          value={description}
          onChange={(e) => setDescription(e.target.value)}
          placeholder="Optional note"
          className="flex-1 rounded-xl border border-zinc-300 bg-zinc-50 px-3 py-2 text-xs dark:border-zinc-800 dark:bg-zinc-950"
        />
        <button
          type="submit"
          disabled={creating || !name.trim()}
          className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-zinc-950 px-4 py-2 text-xs font-semibold text-white disabled:opacity-50 dark:bg-zinc-100 dark:text-zinc-950"
        >
          <Plus className="h-3.5 w-3.5" /> Create
        </button>
      </form>

      {playlists.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-zinc-300 p-10 text-center text-xs text-zinc-500 dark:border-zinc-800">
          <ListVideo className="mx-auto mb-2 h-6 w-6 text-zinc-400" />
          No playlists created yet.
        </div>
      ) : (
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {playlists.map((pl) => (
            <div
              key={pl.id}
              className="flex flex-col justify-between rounded-2xl border border-zinc-200 bg-white p-4 dark:border-zinc-800 dark:bg-zinc-900/50"
            >
              <div
                onClick={() => onOpenPlaylist(pl.id)}
                className="cursor-pointer space-y-1"
              >
                <div className="flex items-center justify-between">
                  <span className="text-sm font-semibold hover:text-emerald-500">
                    {pl.name}
                  </span>
                  <span className="rounded border border-zinc-200 px-1.5 py-0.5 font-mono text-[10px] text-zinc-500 dark:border-zinc-800">
                    {pl.item_count}
                  </span>
                </div>
                {pl.description && (
                  <p className="text-xs text-zinc-500">{pl.description}</p>
                )}
              </div>
              <div className="mt-3 flex justify-end border-t border-zinc-100 pt-2 dark:border-zinc-800">
                <button
                  type="button"
                  onClick={() => handleDelete(pl.id)}
                  className="rounded p-1 text-zinc-400 hover:text-red-500"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
