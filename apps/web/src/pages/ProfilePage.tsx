import { Suspense, lazy, useState } from "react";
import type { CSSProperties, FormEvent } from "react";
import { Link, useParams } from "react-router-dom";
import Avatar from "../components/Avatar";
import AvatarEditor, { PhotoNotice } from "../components/AvatarEditor";
import EarningsCard from "../components/EarningsCard";
import EmptyState from "../components/EmptyState";
import Icon from "../components/Icon";
import PlusBadge from "../components/PlusBadge";
import PostList from "../components/PostList";
import PostMenu from "../components/PostMenu";
import { ProfileSkeleton } from "../components/Skeleton";
import { useBanUser, useUnbanUser } from "../hooks/useModeration";
import { useAvatarAllowance, useProfilePhoto } from "../hooks/useProfilePhoto";
import { useProfile, useToggleFollow, useUpdateProfile, useUserPosts } from "../hooks/useSocial";
import { useRemoveBlock, useSetBlock } from "../hooks/useBlocks";
import { formatCount, formatDate } from "../lib/format";
import { hueFor } from "../lib/hue";
import { copyLink, shareContent } from "../lib/share";
import { useAuth } from "../store/auth";
import { BIO_MAX_LENGTH } from "@commune/shared";
import { confirm } from "../lib/confirm";

const JOINED: Intl.DateTimeFormatOptions = { month: "long", year: "numeric" };
const ProfileQrSheet = lazy(() => import("../components/ProfileQrSheet"));

export default function ProfilePage() {
  const { username = "" } = useParams();
  const { user: me } = useAuth();
  const profile = useProfile(username);
  const posts = useUserPosts(username);
  const follow = useToggleFollow(username);
  const update = useUpdateProfile();
  const ban = useBanUser(username);
  const unban = useUnbanUser(username);
  const setBlock = useSetBlock();
  const removeBlock = useRemoveBlock();
  const allowance = useAvatarAllowance(Boolean(me && profile.data && me.id === profile.data.id));
  const photo = useProfilePhoto(allowance.data);
  const [editing, setEditing] = useState(false);
  const [bio, setBio] = useState("");
  const [qrOpen, setQrOpen] = useState(false);

  const bioRemaining = BIO_MAX_LENGTH - bio.length;

  const bioCountState = bioRemaining <= 0 ? "at-limit" : bioRemaining <= 20 ? "near" : "normal";

  const bioCountHint = bioRemaining <= 20 ? `${bioRemaining} characters remaining.` : "";

  if (profile.isLoading) return <ProfileSkeleton />;
  if (profile.isError || !profile.data) return <p className="error center">User not found.</p>;

  const p = profile.data;
  const isMe = me?.id === p.id;
  const isAdmin = me?.role === "admin";
  const hue = hueFor(p.username);

  const suspend = async () => {
    const answer = await confirm({
      title: `Suspend @${p.username}?`,
      body: "They will be logged out and unable to post.",
      confirmLabel: "Suspend",
      danger: true,
      checkbox: { label: "Also delete all of their posts (can't be undone)" },
    });
    if (answer.confirmed) ban.mutate(answer.checked);
  };

  const startEditing = () => {
    setBio(p.bio);
    setEditing(true);
  };

  const save = (e: FormEvent) => {
    e.preventDefault();
    update.mutate({ bio }, { onSuccess: () => setEditing(false) });
  };

  const shareProfile = () => {
    const profilePath = `/u/${p.username}`;
    void shareContent({
      title: `@${p.username} on Commune`,
      url: `${window.location.origin}${profilePath}`,
      to: profilePath,
      copiedBody: "Share this profile with anyone.",
    });
  };

  const shareButton = (
    <button
      type="button"
      className="btn btn-outline"
      onClick={shareProfile}
      aria-label={`Share @${p.username}'s profile`}
    >
      <Icon name="share" size={18} /> Share
    </button>
  );

  const profileMenu = (
    <PostMenu
      label={`More options for @${p.username}'s profile`}
      items={[
        {
          key: "qr",
          label: "QR code",
          icon: "qr",
          onSelect: () => setQrOpen(true),
        },
        {
          key: "copy",
          label: "Copy link",
          icon: "link",
          onSelect: () => {
            const profilePath = `/u/${encodeURIComponent(p.username)}`;
            void copyLink({ to: profilePath, copiedBody: "Share this profile with anyone." });
          },
        },
      ]}
    />
  );

  const joined = formatDate(p.createdAt, JOINED, "en");

  return (
    <>
      <section className="card profile" style={{ "--hue": hue.bg } as CSSProperties}>
        <div className="profile-cover" aria-hidden="true" />

        <div className="profile-body">
          <div className="profile-head">
            <div className="profile-avatar">
              {isMe ? (
                <AvatarEditor username={p.username} url={p.avatarUrl} size={96} photo={photo} />
              ) : (
                <Avatar username={p.username} url={p.avatarUrl} size={96} />
              )}
            </div>

            <div className="profile-actions">
              {isMe ? (
                !editing && (
                  <>
                    <button className="btn btn-outline" onClick={startEditing}>
                      Edit profile
                    </button>
                    {shareButton}
                    {profileMenu}
                  </>
                )
              ) : (
                <>
                  <button
                    className={`btn ${p.followedByMe ? "btn-outline" : ""}`}
                    onClick={() => follow.mutate()}
                    disabled={follow.isPending}
                  >
                    {p.followedByMe ? "Following" : "Follow"}
                  </button>
                  <Link
                    className="btn btn-outline"
                    to={`/messages?to=${encodeURIComponent(p.username)}`}
                  >
                    <Icon name="mail" size={18} /> Message
                  </Link>
                  {shareButton}
                  {profileMenu}

                  {p.blockKind ? (
                    <button
                      className="btn btn-outline"
                      disabled={removeBlock.isPending}
                      onClick={() => removeBlock.mutate(p.username)}
                    >
                      {p.blockKind === "block" ? "Unblock" : "Unmute"}
                    </button>
                  ) : (
                    <>
                      <button
                        className="btn btn-outline"
                        disabled={setBlock.isPending}
                        onClick={() => setBlock.mutate({ username: p.username, kind: "mute" })}
                      >
                        <Icon name="mute" size={18} /> Mute
                      </button>
                      <button
                        className="btn btn-outline"
                        disabled={setBlock.isPending}
                        onClick={async () => {
                          const ok = await confirm({
                            title: `Block @${p.username}?`,
                            body: "They won't be able to follow, message or comment on you, and you won't see their posts. You can unblock them later from Settings.",
                            confirmLabel: "Block",
                            danger: true,
                          });
                          if (ok) setBlock.mutate({ username: p.username, kind: "block" });
                        }}
                      >
                        <Icon name="block" size={18} /> Block
                      </button>
                    </>
                  )}
                </>
              )}
            </div>
          </div>

          <div className="profile-identity">
            <h1 className="profile-name">
              @{p.username} <PlusBadge plus={p.plus} />
            </h1>
            <p className="profile-joined">Joined {joined}</p>
          </div>

          {editing && p.bio && <p className="profile-bio print-only">{p.bio}</p>}
          {editing ? (
            <form onSubmit={save} className="profile-edit">
              <textarea
                id="profile-bio"
                value={bio}
                onChange={(e) => setBio(e.target.value)}
                maxLength={BIO_MAX_LENGTH}
                rows={3}
                placeholder="Tell the community about yourself"
                aria-describedby="profile-bio-count"
              />
              <div className="composer-footer">
                <span
                  id="profile-bio-count"
                  className={`composer-count composer-count--${bioCountState}`}
                >
                  {bio.length}/{BIO_MAX_LENGTH}
                  <span className="sr-only" aria-live="polite">
                    {bioCountHint}
                  </span>
                </span>
                <span className="row">
                  <button type="button" className="btn btn-ghost" onClick={() => setEditing(false)}>
                    Done
                  </button>
                  <button className="btn" disabled={update.isPending}>
                    {update.isPending ? "Saving…" : "Save bio"}
                  </button>
                </span>
              </div>
              {update.isError && <p className="error">{update.error.message}</p>}
            </form>
          ) : p.bio ? (
            <p className="profile-bio">{p.bio}</p>
          ) : isMe ? (
            <button type="button" className="profile-bio-empty" onClick={startEditing}>
              Add a bio so people know who you are
            </button>
          ) : null}

          {isMe && (
            <PhotoNotice allowance={allowance.data} photo={photo} hasPhoto={!!p.avatarUrl} />
          )}

          {(setBlock.isError || removeBlock.isError) && (
            <p className="error">{(setBlock.error ?? removeBlock.error)?.message}</p>
          )}
          {p.banned && <p className="suspended">This account is suspended.</p>}
          {isAdmin && !isMe && p.role !== "admin" && (
            <div className="row">
              {p.banned ? (
                <button
                  className="btn btn-outline"
                  onClick={() => unban.mutate()}
                  disabled={unban.isPending}
                >
                  Lift suspension
                </button>
              ) : (
                <button className="btn btn-danger" onClick={suspend} disabled={ban.isPending}>
                  Suspend user
                </button>
              )}
            </div>
          )}
          {(ban.isError || unban.isError) && (
            <p className="error">{(ban.error ?? unban.error)?.message}</p>
          )}
        </div>

        <dl className="profile-stats">
          <div>
            <dt>Posts</dt>
            <dd>{formatCount(p.postCount ?? 0)}</dd>
          </div>
          <div>
            <dt>
              {p.connectionsHidden ? (
                "Followers"
              ) : (
                <Link to={`/u/${p.username}/followers`}>Followers</Link>
              )}
            </dt>
            <dd>{formatCount(p.followerCount)}</dd>
          </div>
          <div>
            <dt>
              {p.connectionsHidden ? (
                "Following"
              ) : (
                <Link to={`/u/${p.username}/following`}>Following</Link>
              )}
            </dt>
            <dd>{formatCount(p.followingCount)}</dd>
          </div>
        </dl>

        {isMe && (
          <div className="profile-earnings">
            <EarningsCard />
          </div>
        )}
      </section>

      <h2 className="profile-section">
        <Icon name="image" size={18} /> Posts
      </h2>
      <PostList
        query={posts}
        emptyMessage="No posts yet."
        emptyState={
          <EmptyState
            icon="image"
            title="No posts yet"
            description={
              isMe
                ? "Share your first post with the community."
                : `@${p.username} hasn't shared any posts yet.`
            }
            action={
              isMe ? (
                <Link className="btn" to="/">
                  Create a post
                </Link>
              ) : undefined
            }
          />
        }
      />
      {qrOpen && (
        <Suspense fallback={null}>
          <ProfileQrSheet username={p.username} open={qrOpen} onClose={() => setQrOpen(false)} />
        </Suspense>
      )}
    </>
  );
}
