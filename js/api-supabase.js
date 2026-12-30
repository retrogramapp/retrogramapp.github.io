// Real backend: Supabase (accounts, posts, carousels, music, stories, highlights,
// close friends, notes, Direct Messages, group chats, privacy & moderation).
import { createClient } from 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/+esm';
import { SUPABASE_URL, SUPABASE_ANON_KEY } from './config.js?v=28';
import { primeCachedBlob } from './media-cache.js?v=28';

const sb = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, { auth: { flowType: 'pkce' } });
const BUCKET = 'photos';
let me = null;

const USER_COLS = 'id, username, full_name, avatar_url, is_private, is_verified';
const POST_SELECT =
  `id, image_url, thumb_url, caption, filter, location, media_type, video_url, duration_sec, hashtags,
   media_items, music, is_pinned, is_archived, comments_disabled, created_at, user_id,
   user:profiles!posts_user_id_fkey(${USER_COLS}), likes(count), comments(count),
   tags:post_tags(id, x, y, user:profiles!post_tags_tagged_user_id_fkey(${USER_COLS}))`;

function chk({ data, error }) {
  if (error) throw new Error(friendly(error.message));
  return data;
}

function friendly(msg = '') {
  if (/duplicate key.*username/i.test(msg)) return 'That username is taken.';
  if (/Invalid login credentials/i.test(msg)) return 'Wrong email or password.';
  if (/Email not confirmed/i.test(msg)) return 'Check your email and click the confirmation link first.';
  if (/row-level security/i.test(msg)) return 'You don’t have permission to do that.';
  return msg;
}

export function extractHashtags(text = '') {
  if (!text) return [];
  const matches = text.match(/(?:^|\s)#([a-z0-9_]{1,40})/gi) || [];
  return [...new Set(matches.map(m => m.trim().slice(1).toLowerCase()))].slice(0, 30);
}

async function loadMe(session) {
  if (!session) { me = null; return null; }
  const { data } = await sb.from('profiles').select('*').eq('id', session.user.id).maybeSingle();
  me = data || null;
  return me;
}

async function decorate(rows) {
  if (!rows || !rows.length) return [];
  const ids = rows.map(r => r.id);
  let liked = new Set();
  const savedMap = new Map();
  const commentMap = new Map();
  const tasks = [
    sb.from('comments')
      .select(`id, post_id, body, created_at, user:profiles!comments_user_id_fkey(${USER_COLS})`)
      .in('post_id', ids).order('created_at', { ascending: false }).limit(Math.min(120, ids.length * 4)),
  ];
  if (me) {
    tasks.push(
      sb.from('likes').select('post_id').eq('user_id', me.id).in('post_id', ids),
      sb.from('bookmarks').select('post_id, collection').eq('user_id', me.id).in('post_id', ids),
    );
  }
  const results = await Promise.all(tasks);
  for (const c of chk(results[0])) {
    if (!c.user) continue;
    const arr = commentMap.get(c.post_id) || [];
    if (arr.length < 2) { arr.push(c); commentMap.set(c.post_id, arr); }
  }
  if (me) {
    liked = new Set(chk(results[1]).map(r => r.post_id));
    for (const b of chk(results[2])) savedMap.set(b.post_id, b.collection || 'All Saved');
  }
  return rows.map(r => ({
    id: r.id,
    image_url: r.image_url,
    thumb_url: r.thumb_url || null,
    caption: r.caption,
    filter: r.filter,
    location: r.location || null,
    media_type: r.media_type || 'image',
    video_url: r.video_url || null,
    duration_sec: r.duration_sec || null,
    media_items: Array.isArray(r.media_items) ? r.media_items : [],
    music: r.music || null,
    is_pinned: !!r.is_pinned,
    is_archived: !!r.is_archived,
    comments_disabled: !!r.comments_disabled,
    hashtags: r.hashtags || [],
    created_at: r.created_at,
    user: r.user,
    tags: (r.tags || []).filter(t => t.user).map(t => ({
      id: t.id, x: Number(t.x), y: Number(t.y), user: t.user,
    })),
    recent_comments: (commentMap.get(r.id) || []).slice().reverse(),
    like_count: r.likes?.[0]?.count ?? 0,
    comment_count: r.comments?.[0]?.count ?? 0,
    liked_by_me: liked.has(r.id),
    bookmarked_by_me: savedMap.has(r.id),
    saved_collection: savedMap.get(r.id) || null,
  }));
}

const imgMime = blob => (blob?.type === 'image/webp' ? 'image/webp' : 'image/jpeg');
const imgExt = blob => (blob?.type === 'image/webp' ? 'webp' : 'jpg');

async function uploadMedia(blob, name, contentType = 'image/jpeg') {
  const cleanType = String(contentType || 'image/jpeg').split(';')[0].trim();
  const path = `${me.id}/${name}`;
  chk(await sb.storage.from(BUCKET).upload(path, blob, { contentType: cleanType, cacheControl: '31536000', upsert: false }));
  const { data } = sb.storage.from(BUCKET).getPublicUrl(path);
  if (cleanType.startsWith('image/')) primeCachedBlob(data.publicUrl, blob);
  return { path, url: data.publicUrl };
}

function requireMe() {
  if (!me) throw new Error('Please log in first.');
}

// Short 30s in-memory graph caches to eliminate redundant cross-ocean round-trips
const _graphCache = { uid: null, following: null, muted: null, blocked: null, ts: 0 };
function invalidateGraphCache() { _graphCache.following = null; _graphCache.muted = null; _graphCache.blocked = null; _graphCache.ts = 0; }
function ensureGraphUser() {
  const uid = me?.id || null;
  if (_graphCache.uid !== uid || (Date.now() - _graphCache.ts) > 30000) {
    _graphCache.uid = uid;
    invalidateGraphCache();
  }
}

async function getMyFollowingSet() {
  if (!me) return new Set();
  ensureGraphUser();
  if (_graphCache.following) return _graphCache.following;
  const rows = chk(await sb.from('follows').select('following_id').eq('follower_id', me.id));
  _graphCache.following = new Set(rows.map(r => r.following_id));
  _graphCache.ts = Date.now();
  return _graphCache.following;
}

async function getMutedSet() {
  if (!me) return new Set();
  ensureGraphUser();
  if (_graphCache.muted) return _graphCache.muted;
  const rows = chk(await sb.from('mutes').select('muted_id').eq('muter_id', me.id));
  _graphCache.muted = new Set(rows.map(r => r.muted_id));
  _graphCache.ts = Date.now();
  return _graphCache.muted;
}

async function getBlockedSet() {
  if (!me) return new Set();
  ensureGraphUser();
  if (_graphCache.blocked) return _graphCache.blocked;
  const rows = chk(await sb.from('blocks').select('blocker_id, blocked_id')
    .or(`blocker_id.eq.${me.id},blocked_id.eq.${me.id}`));
  const s = new Set();
  for (const r of rows) {
    if (r.blocker_id !== me.id) s.add(r.blocker_id);
    if (r.blocked_id !== me.id) s.add(r.blocked_id);
  }
  _graphCache.blocked = s;
  _graphCache.ts = Date.now();
  return s;
}

export const api = {
  async init() {
    const { data: { session } } = await sb.auth.getSession();
    return loadMe(session);
  },

  currentUser() { return me; },

  onAuthChange(cb) {
    sb.auth.onAuthStateChange((_event, session) => {
      setTimeout(async () => cb(await loadMe(session)), 0);
    });
  },

  async usernameAvailable(username) {
    const data = chk(await sb.from('profiles').select('id').eq('username', username.toLowerCase()).maybeSingle());
    return !data;
  },

  async signUp({ email, password, username, fullName }) {
    username = username.toLowerCase();
    if (!(await this.usernameAvailable(username))) throw new Error('That username is taken.');
    const { data, error } = await sb.auth.signUp({
      email, password,
      options: {
        data: { username, full_name: fullName },
        emailRedirectTo: location.origin + location.pathname,
      },
    });
    if (error) throw new Error(friendly(error.message));
    if (!data.session) return { needsConfirm: true };
    await loadMe(data.session);
    return { needsConfirm: false };
  },

  async signIn({ email, password }) {
    const { data, error } = await sb.auth.signInWithPassword({ email, password });
    if (error) throw new Error(friendly(error.message));
    return loadMe(data.session);
  },

  async signOut() {
    await sb.auth.signOut();
    me = null;
    invalidateGraphCache();
  },

  async resetPassword(email) {
    const { error } = await sb.auth.resetPasswordForEmail(email, {
      redirectTo: location.origin + location.pathname + '#/edit',
    });
    if (error) throw new Error(friendly(error.message));
  },

  async updatePassword(newPassword) {
    requireMe();
    const { error } = await sb.auth.updateUser({ password: newPassword });
    if (error) throw new Error(friendly(error.message));
  },

  async getProfile(username) {
    const p = chk(await sb.from('profiles').select('*').eq('username', username.toLowerCase()).maybeSingle());
    if (!p) return null;
    const [followRow, followsMeRow, reqRow, blockRow, muteRow] = await Promise.all([
      me && me.id !== p.id
        ? sb.from('follows').select('follower_id').eq('follower_id', me.id).eq('following_id', p.id).maybeSingle()
        : Promise.resolve({ data: null }),
      me && me.id !== p.id
        ? sb.from('follows').select('follower_id').eq('follower_id', p.id).eq('following_id', me.id).maybeSingle()
        : Promise.resolve({ data: null }),
      me && me.id !== p.id
        ? sb.from('follow_requests').select('requester_id').eq('requester_id', me.id).eq('target_id', p.id).maybeSingle()
        : Promise.resolve({ data: null }),
      me && me.id !== p.id
        ? sb.from('blocks').select('blocker_id').eq('blocker_id', me.id).eq('blocked_id', p.id).maybeSingle()
        : Promise.resolve({ data: null }),
      me && me.id !== p.id
        ? sb.from('mutes').select('muter_id').eq('muter_id', me.id).eq('muted_id', p.id).maybeSingle()
        : Promise.resolve({ data: null }),
    ]);
    const isFollowing = !!followRow.data;
    const followsMe = !!followsMeRow.data;
    const isRequested = !!reqRow.data;
    const isBlocked = !!blockRow.data;
    const canView = !isBlocked && (me?.id === p.id || isFollowing);
    return {
      ...p,
      is_private: true,
      is_verified: !!p.is_verified,
      post_count: p.post_count || 0,
      follower_count: p.follower_count || 0,
      following_count: p.following_count || 0,
      is_following: isFollowing,
      follows_me: followsMe,
      is_mutual: !isBlocked && isFollowing && followsMe,
      is_requested: isRequested,
      is_blocked: isBlocked,
      is_muted: !!muteRow.data,
      can_view_posts: canView,
    };
  },

  async updateProfile({ username, fullName, bio, website, avatarBlob, removeAvatar = false }) {
    requireMe();
    const patch = {
      full_name: fullName || null,
      bio: bio || null,
      website: website || null,
      is_private: true,
    };
    if (username !== undefined) {
      const cleanU = username.toLowerCase().trim();
      if (cleanU && cleanU !== me.username) {
        if (!/^[a-z0-9_.]{3,30}$/.test(cleanU)) throw new Error('Usernames must be 3–30 letters, numbers, periods, or underscores.');
        if (!(await this.usernameAvailable(cleanU))) throw new Error('That username is taken.');
        patch.username = cleanU;
      }
    }
    if (removeAvatar) {
      patch.avatar_url = null;
    } else if (avatarBlob) {
      const { url } = await uploadMedia(avatarBlob, `avatar-${Date.now()}.${imgExt(avatarBlob)}`, imgMime(avatarBlob));
      patch.avatar_url = url;
    }
    me = chk(await sb.from('profiles').update(patch).eq('id', me.id).select().single());
    return me;
  },

  async follow(userId) {
    requireMe();
    const { error } = await sb.from('follow_requests').insert({ requester_id: me.id, target_id: userId });
    if (error && error.code !== '23505') throw new Error(friendly(error.message));
    return { status: 'requested' };
  },

  async unfollow(userId) {
    requireMe();
    await Promise.all([
      sb.from('follows').delete().eq('follower_id', me.id).eq('following_id', userId),
      sb.from('follow_requests').delete().eq('requester_id', me.id).eq('target_id', userId),
    ]);
    invalidateGraphCache();
  },

  async removeFollower(followerId) {
    requireMe();
    chk(await sb.from('follows').delete().eq('follower_id', followerId).eq('following_id', me.id));
  },

  async getFollowRequests() {
    requireMe();
    const [reqRes, myFollowing, mySentReqs] = await Promise.all([
      sb.from('follow_requests')
        .select(`created_at, user:profiles!follow_requests_requester_id_fkey(${USER_COLS})`)
        .eq('target_id', me.id).order('created_at', { ascending: false }),
      getMyFollowingSet(),
      sb.from('follow_requests').select('target_id').eq('requester_id', me.id),
    ]);
    const sentSet = new Set(chk(mySentReqs).map(r => r.target_id));
    return chk(reqRes).filter(r => r.user).map(r => ({
      ...r,
      is_following: myFollowing.has(r.user.id),
      is_requested: sentSet.has(r.user.id),
    }));
  },

  async approveFollowRequest(requesterId) {
    requireMe();
    const { error } = await sb.from('follows').insert({ follower_id: requesterId, following_id: me.id });
    if (error && error.code !== '23505') throw new Error(friendly(error.message));
    chk(await sb.from('follow_requests').delete().eq('requester_id', requesterId).eq('target_id', me.id));
  },

  async declineFollowRequest(requesterId) {
    requireMe();
    chk(await sb.from('follow_requests').delete().eq('requester_id', requesterId).eq('target_id', me.id));
  },

  async getFollowers(userId) {
    const [rows, mySet] = await Promise.all([
      sb.from('follows')
        .select(`u:profiles!follows_follower_id_fkey(${USER_COLS})`)
        .eq('following_id', userId).order('created_at', { ascending: false }),
      getMyFollowingSet(),
    ]);
    return chk(rows).map(r => r.u).filter(Boolean).map(u => ({ ...u, is_following: mySet.has(u.id) }));
  },

  async getFollowing(userId) {
    const [rows, mySet] = await Promise.all([
      sb.from('follows')
        .select(`u:profiles!follows_following_id_fkey(${USER_COLS})`)
        .eq('follower_id', userId).order('created_at', { ascending: false }),
      getMyFollowingSet(),
    ]);
    return chk(rows).map(r => r.u).filter(Boolean).map(u => ({ ...u, is_following: mySet.has(u.id) }));
  },

  async getMutuals() {
    requireMe();
    const [followingRes, followersRes, blockedSet] = await Promise.all([
      sb.from('follows').select(`u:profiles!follows_following_id_fkey(${USER_COLS})`).eq('follower_id', me.id),
      sb.from('follows').select('follower_id').eq('following_id', me.id),
      getBlockedSet(),
    ]);
    const followerIds = new Set(chk(followersRes).map(r => r.follower_id));
    return chk(followingRes)
      .map(r => r.u)
      .filter(u => u && followerIds.has(u.id) && !blockedSet.has(u.id))
      .map(u => ({ ...u, is_following: true, is_mutual: true }));
  },

  async getSuggestedUsers(limit = 8) {
    requireMe();
    const [followingSet, blockedSet, res] = await Promise.all([
      getMyFollowingSet(),
      getBlockedSet(),
      sb.from('profiles').select(`${USER_COLS}, bio`).order('created_at', { ascending: false }).limit(40),
    ]);
    return chk(res)
      .filter(u => u.id !== me.id && !followingSet.has(u.id) && !blockedSet.has(u.id))
      .slice(0, limit);
  },

  async blockUser(userId) {
    requireMe();
    const { error } = await sb.from('blocks').insert({ blocker_id: me.id, blocked_id: userId });
    if (error && error.code !== '23505') throw new Error(friendly(error.message));
    await Promise.all([
      sb.from('follows').delete().eq('follower_id', me.id).eq('following_id', userId),
      sb.from('follows').delete().eq('follower_id', userId).eq('following_id', me.id),
      sb.from('follow_requests').delete().eq('requester_id', me.id).eq('target_id', userId),
      sb.from('follow_requests').delete().eq('requester_id', userId).eq('target_id', me.id),
    ]);
    invalidateGraphCache();
  },

  async unblockUser(userId) {
    requireMe();
    chk(await sb.from('blocks').delete().eq('blocker_id', me.id).eq('blocked_id', userId));
    invalidateGraphCache();
  },

  async getBlockedUsers() {
    requireMe();
    const rows = chk(await sb.from('blocks')
      .select(`u:profiles!blocks_blocked_id_fkey(${USER_COLS})`)
      .eq('blocker_id', me.id).order('created_at', { ascending: false }));
    return rows.map(r => r.u).filter(Boolean);
  },

  async muteUser(userId) {
    requireMe();
    const { error } = await sb.from('mutes').insert({ muter_id: me.id, muted_id: userId });
    if (error && error.code !== '23505') throw new Error(friendly(error.message));
    invalidateGraphCache();
  },

  async unmuteUser(userId) {
    requireMe();
    chk(await sb.from('mutes').delete().eq('muter_id', me.id).eq('muted_id', userId));
    invalidateGraphCache();
  },

  async getMutedUsers() {
    requireMe();
    const rows = chk(await sb.from('mutes')
      .select(`u:profiles!mutes_muted_id_fkey(${USER_COLS})`)
      .eq('muter_id', me.id).order('created_at', { ascending: false }));
    return rows.map(r => r.u).filter(Boolean);
  },

  async getFeed({ before = null, limit = 15 } = {}) {
    requireMe();
    const [followingSet, muted] = await Promise.all([
      getMyFollowingSet(),
      getMutedSet(),
    ]);
    const ids = [me.id, ...[...followingSet].filter(id => !muted.has(id))];
    let q = sb.from('posts').select(POST_SELECT)
      .in('user_id', ids).eq('is_archived', false)
      .order('created_at', { ascending: false }).limit(limit);
    if (before) q = q.lt('created_at', before);
    return decorate(chk(await q));
  },

  async getExplore({ before = null, limit = 24 } = {}) {
    const muted = await getMutedSet();
    let q = sb.from('posts').select('id, image_url, thumb_url, media_type, media_items, is_pinned, user_id, created_at')
      .eq('is_archived', false).order('created_at', { ascending: false }).limit(limit + 12);
    if (before) q = q.lt('created_at', before);
    return chk(await q).filter(p => !muted.has(p.user_id)).slice(0, limit);
  },

  async getUserPosts(userId, { full = false, before = null, limit = 30 } = {}) {
    let q = sb.from('posts')
      .select(full ? POST_SELECT : 'id, image_url, thumb_url, media_type, media_items, is_pinned, created_at')
      .eq('user_id', userId).eq('is_archived', false)
      .order('is_pinned', { ascending: false })
      .order('created_at', { ascending: false }).limit(limit);
    if (before) q = q.lt('created_at', before);
    const rows = chk(await q);
    return full ? decorate(rows) : rows;
  },

  async getArchivedPosts() {
    requireMe();
    return chk(await sb.from('posts')
      .select('id, image_url, thumb_url, media_type, media_items, created_at')
      .eq('user_id', me.id).eq('is_archived', true)
      .order('created_at', { ascending: false }).limit(60));
  },

  async getUserPlaces(userId) {
    const rows = chk(await sb.from('posts')
      .select('id, image_url, thumb_url, location, location_lower, created_at')
      .eq('user_id', userId).eq('is_archived', false).not('location', 'is', null)
      .order('created_at', { ascending: false }).limit(120));
    const map = new Map();
    for (const r of rows) {
      const k = r.location_lower || r.location.toLowerCase();
      if (!map.has(k)) map.set(k, { location: r.location, count: 1, thumb: r.thumb_url || r.image_url });
      else map.get(k).count++;
    }
    return [...map.values()];
  },

  async getTaggedPosts(userId) {
    const rows = chk(await sb.from('post_tags')
      .select('post:posts!post_tags_post_id_fkey!inner(id, image_url, thumb_url, media_type, media_items, is_archived, created_at)')
      .eq('tagged_user_id', userId).order('created_at', { ascending: false }).limit(60));
    return rows.map(r => r.post).filter(p => p && !p.is_archived);
  },

  async getSavedPosts(collection = null) {
    requireMe();
    const rows = chk(await sb.from('bookmarks')
      .select('collection, post:posts!bookmarks_post_id_fkey!inner(id, image_url, thumb_url, media_type, media_items, is_archived, created_at)')
      .eq('user_id', me.id).order('created_at', { ascending: false }).limit(120));
    const valid = rows.filter(r => r.post && !r.post.is_archived);
    const counts = new Map();
    for (const r of valid) {
      const c = r.collection || 'All Saved';
      counts.set(c, (counts.get(c) || 0) + 1);
    }
    const collections = [{ name: 'All Saved', count: valid.length },
      ...[...counts.entries()].filter(([k]) => k !== 'All Saved').map(([name, count]) => ({ name, count }))];
    const filtered = (!collection || collection === 'All Saved')
      ? valid.map(r => r.post)
      : valid.filter(r => r.collection === collection).map(r => r.post);
    return { posts: filtered, collections };
  },

  async getHashtagPosts(tag, { before = null, limit = 30 } = {}) {
    const clean = tag.toLowerCase().replace(/^#/, '');
    let q = sb.from('posts').select('id, image_url, thumb_url, media_type, media_items, created_at', { count: 'exact' })
      .eq('is_archived', false).contains('hashtags', [clean]).order('created_at', { ascending: false }).limit(limit);
    if (before) q = q.lt('created_at', before);
    const { data, count, error } = await q;
    if (error) throw new Error(friendly(error.message));
    return { posts: data || [], count: count || 0 };
  },

  async getLocationPosts(location, { before = null, limit = 30 } = {}) {
    const clean = location.trim().toLowerCase();
    let q = sb.from('posts').select('id, image_url, thumb_url, media_type, media_items, created_at', { count: 'exact' })
      .eq('is_archived', false).eq('location_lower', clean).order('created_at', { ascending: false }).limit(limit);
    if (before) q = q.lt('created_at', before);
    const { data, count, error } = await q;
    if (error) throw new Error(friendly(error.message));
    return { posts: data || [], count: count || 0 };
  },

  async searchPosts(q) {
    const clean = q.trim();
    if (!clean) return [];
    return chk(await sb.from('posts')
      .select('id, image_url, thumb_url, media_type, media_items, caption, created_at')
      .eq('is_archived', false).ilike('caption', `%${clean}%`)
      .order('created_at', { ascending: false }).limit(36));
  },

  async getPost(id) {
    const row = chk(await sb.from('posts').select(POST_SELECT).eq('id', id).maybeSingle());
    if (!row) return null;
    return (await decorate([row]))[0];
  },

  async createPost({ blob, thumbBlob = null, mediaBlobs = null, videoFile = null, durationSec = null, caption = '', filter = 'normal', location = '', tags = [], music = null }) {
    requireMe();
    let firstImg, mediaItems = [], thumbUp = null;
    const thumbTask = thumbBlob
      ? uploadMedia(thumbBlob, `thumb-${crypto.randomUUID()}.${imgExt(thumbBlob)}`, imgMime(thumbBlob)).catch(() => null)
      : Promise.resolve(null);

    if (mediaBlobs && mediaBlobs.length > 1) {
      const [uploads, th] = await Promise.all([
        Promise.all(
          mediaBlobs.map(item => uploadMedia(item.blob, `${crypto.randomUUID()}.${imgExt(item.blob)}`, imgMime(item.blob))
            .then(u => ({ url: u.url, path: u.path, filter: item.filter || filter })))
        ),
        thumbTask,
      ]);
      firstImg = { url: uploads[0].url, path: uploads[0].path };
      mediaItems = uploads;
      thumbUp = th;
    } else {
      const [img, th] = await Promise.all([
        uploadMedia(blob, `${crypto.randomUUID()}.${imgExt(blob)}`, imgMime(blob)),
        thumbTask,
      ]);
      firstImg = img;
      thumbUp = th;
    }
    let videoUrl = null, videoPath = null, mediaType = 'image';
    if (videoFile) {
      const cleanMime = (videoFile.type || '').split(';')[0].trim();
      const ext = cleanMime === 'video/webm' ? 'webm'
        : cleanMime === 'video/quicktime' ? 'mov'
        : cleanMime === 'video/mp4' ? 'mp4'
        : ((videoFile.name?.split('.').pop() || 'mp4').toLowerCase().replace(/[^a-z0-9]/g, '') || 'mp4');
      const mime = cleanMime || (ext === 'webm' ? 'video/webm' : ext === 'mov' ? 'video/quicktime' : 'video/mp4');
      const vid = await uploadMedia(videoFile, `${crypto.randomUUID()}.${ext}`, mime);
      videoUrl = vid.url; videoPath = vid.path; mediaType = 'video';
    }
    const hashtags = extractHashtags(caption);
    const row = chk(await sb.from('posts')
      .insert({
        user_id: me.id,
        image_url: firstImg.url,
        image_path: firstImg.path,
        thumb_url: thumbUp?.url || null,
        thumb_path: thumbUp?.path || null,
        media_items: mediaItems,
        music: music || null,
        caption: caption || null,
        filter,
        location: location || null,
        media_type: mediaType,
        video_url: videoUrl,
        video_path: videoPath,
        duration_sec: durationSec ? Math.min(15, Number(durationSec.toFixed(1))) : null,
        hashtags,
      })
      .select('id').single());

    if (tags && tags.length) {
      await sb.from('post_tags').insert(tags.map(t => ({
        post_id: row.id, tagged_user_id: t.user.id,
        x: Number(t.x.toFixed(4)), y: Number(t.y.toFixed(4)),
      })));
    }
    return row.id;
  },

  async updatePost(id, { caption = '', location = '' }) {
    requireMe();
    const hashtags = extractHashtags(caption);
    const row = chk(await sb.from('posts')
      .update({ caption: caption || null, location: location || null, hashtags })
      .eq('id', id).eq('user_id', me.id)
      .select(POST_SELECT).single());
    return (await decorate([row]))[0];
  },

  async togglePinPost(id, pinned) {
    requireMe();
    if (pinned) {
      const { count } = await sb.from('posts').select('id', { count: 'exact', head: true })
        .eq('user_id', me.id).eq('is_pinned', true).eq('is_archived', false);
      if ((count || 0) >= 3) throw new Error('You can pin up to 3 posts. Unpin one first.');
    }
    chk(await sb.from('posts').update({ is_pinned: !!pinned }).eq('id', id).eq('user_id', me.id));
  },

  async toggleArchivePost(id, archived) {
    requireMe();
    const patch = { is_archived: !!archived };
    if (archived) patch.is_pinned = false;
    chk(await sb.from('posts').update(patch).eq('id', id).eq('user_id', me.id));
  },

  async toggleCommentsDisabled(id, disabled) {
    requireMe();
    chk(await sb.from('posts').update({ comments_disabled: !!disabled }).eq('id', id).eq('user_id', me.id));
  },

  async deletePost(id) {
    requireMe();
    const row = chk(await sb.from('posts').select('image_path, thumb_path, video_path, media_items').eq('id', id).eq('user_id', me.id).maybeSingle());
    if (!row) return;
    chk(await sb.from('posts').delete().eq('id', id));
    const paths = [row.image_path, row.thumb_path, row.video_path, ...(row.media_items || []).map(x => x.path)].filter(Boolean);
    if (paths.length) await sb.storage.from(BUCKET).remove([...new Set(paths)]);
  },

  async addPostTag(postId, userId, x, y) {
    requireMe();
    const { error } = await sb.from('post_tags').insert({
      post_id: postId, tagged_user_id: userId, x: Number(x.toFixed(4)), y: Number(y.toFixed(4)),
    });
    if (error && error.code !== '23505') throw new Error(friendly(error.message));
  },

  async removePostTag(postId, userId) {
    requireMe();
    chk(await sb.from('post_tags').delete().eq('post_id', postId).eq('tagged_user_id', userId));
  },

  async like(postId) {
    requireMe();
    const { error } = await sb.from('likes').insert({ user_id: me.id, post_id: postId });
    if (error && error.code !== '23505') throw new Error(friendly(error.message));
  },

  async unlike(postId) {
    requireMe();
    chk(await sb.from('likes').delete().eq('user_id', me.id).eq('post_id', postId));
  },

  async getPostLikes(postId) {
    const [rows, mySet] = await Promise.all([
      sb.from('likes').select(`u:profiles!likes_user_id_fkey(${USER_COLS})`).eq('post_id', postId).order('created_at', { ascending: false }).limit(100),
      getMyFollowingSet(),
    ]);
    return chk(rows).map(r => r.u).filter(Boolean).map(u => ({ ...u, is_following: mySet.has(u.id) }));
  },

  async bookmark(postId, collection = 'All Saved') {
    requireMe();
    chk(await sb.from('bookmarks').upsert(
      { user_id: me.id, post_id: postId, collection: collection || 'All Saved' },
      { onConflict: 'user_id,post_id' }
    ));
  },

  async unbookmark(postId) {
    requireMe();
    chk(await sb.from('bookmarks').delete().eq('user_id', me.id).eq('post_id', postId));
  },

  async getComments(postId) {
    const rows = chk(await sb.from('comments')
      .select(`id, body, created_at, user:profiles!comments_user_id_fkey(${USER_COLS}), comment_likes(count)`)
      .eq('post_id', postId).order('created_at', { ascending: true }));
    let liked = new Set();
    if (me && rows.length) {
      const cl = chk(await sb.from('comment_likes').select('comment_id')
        .eq('user_id', me.id).in('comment_id', rows.map(r => r.id)));
      liked = new Set(cl.map(r => r.comment_id));
    }
    return rows.map(r => ({
      id: r.id, body: r.body, created_at: r.created_at, user: r.user,
      like_count: r.comment_likes?.[0]?.count ?? 0,
      liked_by_me: liked.has(r.id),
    }));
  },

  async addComment(postId, body) {
    requireMe();
    const r = chk(await sb.from('comments')
      .insert({ post_id: postId, user_id: me.id, body })
      .select(`id, body, created_at, user:profiles!comments_user_id_fkey(${USER_COLS})`).single());
    return { ...r, like_count: 0, liked_by_me: false };
  },

  async likeComment(commentId) {
    requireMe();
    const { error } = await sb.from('comment_likes').insert({ user_id: me.id, comment_id: commentId });
    if (error && error.code !== '23505') throw new Error(friendly(error.message));
  },

  async unlikeComment(commentId) {
    requireMe();
    chk(await sb.from('comment_likes').delete().eq('user_id', me.id).eq('comment_id', commentId));
  },

  async deleteComment(id) {
    requireMe();
    chk(await sb.from('comments').delete().eq('id', id));
  },

  async getActivity() {
    requireMe();
    const [likes, comments, follows, tags, myFollowing, mySentReqs] = await Promise.all([
      sb.from('likes').select(`created_at, user:profiles!likes_user_id_fkey(${USER_COLS}), post:posts!likes_post_id_fkey!inner(id, image_url, thumb_url, user_id)`)
        .eq('post.user_id', me.id).neq('user_id', me.id).order('created_at', { ascending: false }).limit(40),
      sb.from('comments').select(`body, created_at, user:profiles!comments_user_id_fkey(${USER_COLS}), post:posts!comments_post_id_fkey!inner(id, image_url, thumb_url, user_id)`)
        .eq('post.user_id', me.id).neq('user_id', me.id).order('created_at', { ascending: false }).limit(40),
      sb.from('follows').select(`created_at, user:profiles!follows_follower_id_fkey(${USER_COLS})`)
        .eq('following_id', me.id).order('created_at', { ascending: false }).limit(40),
      sb.from('post_tags').select(`created_at, post:posts!post_tags_post_id_fkey!inner(id, image_url, thumb_url, user:profiles!posts_user_id_fkey(${USER_COLS}))`)
        .eq('tagged_user_id', me.id).order('created_at', { ascending: false }).limit(20),
      getMyFollowingSet(),
      sb.from('follow_requests').select('target_id').eq('requester_id', me.id),
    ]);
    const sentSet = new Set(chk(mySentReqs).map(r => r.target_id));
    const items = [
      ...chk(likes).map(r => ({ type: 'like', ...r })),
      ...chk(comments).map(r => ({ type: 'comment', ...r })),
      ...chk(follows).filter(r => r.user).map(r => ({
        type: 'follow',
        ...r,
        is_following: myFollowing.has(r.user.id),
        is_requested: sentSet.has(r.user.id),
      })),
      ...chk(tags).filter(r => r.post?.user && r.post.user.id !== me.id)
        .map(r => ({ type: 'tag', created_at: r.created_at, user: r.post.user, post: { id: r.post.id, image_url: r.post.image_url, thumb_url: r.post.thumb_url || null } })),
    ];
    return items.sort((a, b) => b.created_at.localeCompare(a.created_at)).slice(0, 60);
  },

  async getFollowingActivity() {
    requireMe();
    const followingIds = [...(await getMyFollowingSet())];
    if (!followingIds.length) return [];
    const [likes, comments, follows] = await Promise.all([
      sb.from('likes').select(`created_at, user:profiles!likes_user_id_fkey(${USER_COLS}), post:posts!likes_post_id_fkey!inner(id, image_url, user:profiles!posts_user_id_fkey(${USER_COLS}))`)
        .in('user_id', followingIds).order('created_at', { ascending: false }).limit(30),
      sb.from('comments').select(`body, created_at, user:profiles!comments_user_id_fkey(${USER_COLS}), post:posts!comments_post_id_fkey!inner(id, image_url, user:profiles!posts_user_id_fkey(${USER_COLS}))`)
        .in('user_id', followingIds).order('created_at', { ascending: false }).limit(30),
      sb.from('follows').select(`created_at, user:profiles!follows_follower_id_fkey(${USER_COLS}), target:profiles!follows_following_id_fkey(${USER_COLS})`)
        .in('follower_id', followingIds).order('created_at', { ascending: false }).limit(30),
    ]);
    const items = [
      ...chk(likes).filter(r => r.user && r.post).map(r => ({ type: 'like', ...r })),
      ...chk(comments).filter(r => r.user && r.post).map(r => ({ type: 'comment', ...r })),
      ...chk(follows).filter(r => r.user && r.target).map(r => ({ type: 'follow', ...r })),
    ];
    return items.sort((a, b) => b.created_at.localeCompare(a.created_at)).slice(0, 50);
  },

  async searchUsers(q) {
    const clean = q.toLowerCase().replace(/[^a-z0-9_. ]/g, '').trim();
    if (!clean) return [];
    const [res, blockedSet] = await Promise.all([
      sb.from('profiles').select(USER_COLS)
        .or(`username.ilike.%${clean}%,full_name.ilike.%${clean}%`).limit(25),
      getBlockedSet(),
    ]);
    return chk(res).filter(u => !blockedSet.has(u.id));
  },

  async searchHashtags(q = '') {
    const clean = q.toLowerCase().replace(/[^a-z0-9_]/g, '').trim();
    const rows = chk(await sb.from('posts').select('hashtags').eq('is_archived', false).order('created_at', { ascending: false }).limit(250));
    const counts = new Map();
    for (const r of rows) {
      for (const t of (r.hashtags || [])) {
        if (!clean || t.includes(clean)) counts.set(t, (counts.get(t) || 0) + 1);
      }
    }
    return [...counts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
      .slice(0, 25).map(([tag, count]) => ({ tag, count }));
  },

  async searchLocations(q = '') {
    const clean = q.toLowerCase().trim();
    let query = sb.from('posts').select('location, location_lower')
      .eq('is_archived', false).not('location', 'is', null).order('created_at', { ascending: false }).limit(250);
    if (clean) query = query.ilike('location', `%${clean}%`);
    const rows = chk(await query);
    const counts = new Map(), labels = new Map();
    for (const r of rows) {
      const k = r.location_lower || r.location.toLowerCase();
      counts.set(k, (counts.get(k) || 0) + 1);
      if (!labels.has(k)) labels.set(k, r.location);
    }
    return [...counts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 25)
      .map(([k, count]) => ({ location: labels.get(k), count }));
  },

  // ---------- Music Search (CORS-free JSONP: Apple iTunes -> Deezer fallback for iOS Home Screen PWA) ----------
  async searchMusic(term) {
    const q = term.trim();
    if (!q) return [];
    const loadJsonp = url => new Promise((resolve, reject) => {
      const cbName = '__rgMus_' + Date.now() + '_' + Math.random().toString(36).slice(2, 7);
      const s = document.createElement('script');
      const cleanup = () => {
        clearTimeout(timer);
        try { delete window[cbName]; } catch { window[cbName] = undefined; }
        s.remove();
      };
      const timer = setTimeout(() => { cleanup(); reject(new Error('Music search timed out.')); }, 8000);
      window[cbName] = data => { cleanup(); resolve(data); };
      s.onerror = () => { cleanup(); reject(new Error('Music script failed.')); };
      s.src = `${url}&callback=${cbName}`;
      document.head.appendChild(s);
    });
    const mapItunes = json => (json?.results || []).filter(t => t.previewUrl).map(t => ({
      track: t.trackName,
      artist: t.artistName,
      previewUrl: t.previewUrl.replace(/^http:\/\//i, 'https://'),
      artworkUrl: (t.artworkUrl100 || t.artworkUrl60 || '').replace(/^http:\/\//i, 'https://'),
    }));
    const mapDeezer = json => (json?.data || []).filter(t => t.preview).map(t => ({
      track: t.title_short || t.title,
      artist: t.artist?.name || '',
      previewUrl: t.preview.replace(/^http:\/\//i, 'https://'),
      artworkUrl: (t.album?.cover_medium || t.album?.cover || '').replace(/^http:\/\//i, 'https://'),
    }));

    // 1) Apple iTunes JSONP (bypasses iOS Safari/PWA CORS completely)
    try {
      const data = await loadJsonp(`https://itunes.apple.com/search?media=music&entity=song&limit=15&term=${encodeURIComponent(q)}`);
      const tracks = mapItunes(data);
      if (tracks.length) return tracks;
    } catch {}

    // 2) Deezer JSONP fallback (30s MP3 previews, also CORS-free)
    try {
      const data = await loadJsonp(`https://api.deezer.com/search?q=${encodeURIComponent(q)}&limit=15&output=jsonp`);
      const tracks = mapDeezer(data);
      if (tracks.length) return tracks;
    } catch {}

    // 3) Direct fetch fallback
    const res = await fetch(`https://itunes.apple.com/search?media=music&entity=song&limit=15&term=${encodeURIComponent(q)}`);
    if (!res.ok) throw new Error('Couldn’t reach music search right now.');
    return mapItunes(await res.json());
  },

  // ---------- Stories, Close Friends & Highlights ----------
  async getStoriesFeed() {
    requireMe();
    const [followingSet, mutedSet] = await Promise.all([getMyFollowingSet(), getMutedSet()]);
    const ids = [me.id, ...[...followingSet].filter(id => !mutedSet.has(id))];
    const nowIso = new Date().toISOString();
    const [storiesRes, viewsRes] = await Promise.all([
      sb.from('stories')
        .select(`id, user_id, image_url, media_type, video_url, duration_sec, caption, filter, music, close_friends_only, expires_at, created_at,
                 user:profiles!stories_user_id_fkey(${USER_COLS})`)
        .in('user_id', ids).gt('expires_at', nowIso)
        .order('created_at', { ascending: true }).limit(150),
      sb.from('story_views').select('story_id, liked').eq('viewer_id', me.id),
    ]);
    const viewMap = new Map(chk(viewsRes).map(v => [v.story_id, !!v.liked]));
    const grouped = new Map();
    for (const s of chk(storiesRes)) {
      if (!s.user) continue;
      if (!grouped.has(s.user_id)) {
        grouped.set(s.user_id, { user: s.user, stories: [], hasUnseen: false, hasCloseFriends: false });
      }
      const g = grouped.get(s.user_id);
      const seen = viewMap.has(s.id) || s.user_id === me.id;
      const liked_by_me = viewMap.get(s.id) === true;
      g.stories.push({ ...s, seen, liked_by_me });
      if (!seen) g.hasUnseen = true;
      if (s.close_friends_only) g.hasCloseFriends = true;
    }
    const list = [...grouped.values()];
    list.sort((a, b) => (a.user.id === me.id ? -1 : b.user.id === me.id ? 1 : (b.hasUnseen - a.hasUnseen)));
    return list;
  },

  async createStory({ blob, videoFile = null, durationSec = null, caption = '', filter = 'normal', music = null, closeFriendsOnly = false }) {
    requireMe();
    const up = await uploadMedia(blob, `story-${crypto.randomUUID()}.${imgExt(blob)}`, imgMime(blob));
    let vidUp = null;
    if (videoFile) {
      const cleanType = (videoFile.type || 'video/mp4').split(';')[0];
      const ext = cleanType.includes('webm') ? 'webm' : cleanType.includes('quicktime') ? 'mov' : 'mp4';
      vidUp = await uploadMedia(videoFile, `story-vid-${crypto.randomUUID()}.${ext}`, cleanType);
    }
    return chk(await sb.from('stories')
      .insert({
        user_id: me.id,
        image_url: up.url,
        image_path: up.path,
        media_type: vidUp ? 'video' : 'image',
        video_url: vidUp?.url || null,
        video_path: vidUp?.path || null,
        duration_sec: vidUp ? (durationSec || 15) : null,
        caption: caption || null,
        filter,
        music: music || null,
        close_friends_only: !!closeFriendsOnly,
      })
      .select(`id, user_id, image_url, media_type, video_url, duration_sec, caption, filter, music, close_friends_only, expires_at, created_at`)
      .single());
  },

  async deleteStory(id) {
    requireMe();
    const row = chk(await sb.from('stories').select('image_path, video_path').eq('id', id).eq('user_id', me.id).maybeSingle());
    if (!row) return;
    chk(await sb.from('stories').delete().eq('id', id));
    const paths = [row.image_path, row.video_path].filter(Boolean);
    if (paths.length) await sb.storage.from(BUCKET).remove(paths);
  },

  async markStoryViewed(storyId) {
    if (!me) return;
    await sb.from('story_views').upsert(
      { story_id: storyId, viewer_id: me.id },
      { onConflict: 'story_id,viewer_id', ignoreDuplicates: true }
    );
  },

  async setStoryLike(storyId, liked) {
    requireMe();
    const row = {
      story_id: storyId,
      viewer_id: me.id,
      liked: !!liked,
      liked_at: liked ? new Date().toISOString() : null,
    };
    chk(await sb.from('story_views').upsert(row, { onConflict: 'story_id,viewer_id' }));
  },

  async getStoryViews(storyId) {
    requireMe();
    const rows = chk(await sb.from('story_views')
      .select(`viewed_at, liked, liked_at, user:profiles!story_views_viewer_id_fkey(${USER_COLS})`)
      .eq('story_id', storyId)
      .order('liked', { ascending: false })
      .order('viewed_at', { ascending: false }));
    return rows.filter(r => r.user && r.user.id !== me.id);
  },

  async getMyAllStories() {
    requireMe();
    return chk(await sb.from('stories')
      .select('id, image_url, caption, created_at')
      .eq('user_id', me.id).order('created_at', { ascending: false }).limit(60));
  },

  async getCloseFriends() {
    requireMe();
    const rows = chk(await sb.from('close_friends')
      .select(`u:profiles!close_friends_friend_id_fkey(${USER_COLS})`)
      .eq('user_id', me.id).order('created_at', { ascending: false }));
    return rows.map(r => r.u).filter(Boolean);
  },

  async addCloseFriend(friendId) {
    requireMe();
    const { error } = await sb.from('close_friends').insert({ user_id: me.id, friend_id: friendId });
    if (error && error.code !== '23505') throw new Error(friendly(error.message));
  },

  async removeCloseFriend(friendId) {
    requireMe();
    chk(await sb.from('close_friends').delete().eq('user_id', me.id).eq('friend_id', friendId));
  },

  async getHighlights(userId) {
    const rows = chk(await sb.from('story_highlights')
      .select(`id, title, cover_url, created_at,
               items:story_highlight_items(story:stories(id, user_id, image_url, caption, filter, music, close_friends_only, created_at, user:profiles!stories_user_id_fkey(${USER_COLS})))`)
      .eq('user_id', userId).order('created_at', { ascending: false }));
    return rows.map(h => ({
      id: h.id, title: h.title, cover_url: h.cover_url,
      stories: (h.items || []).map(x => x.story).filter(Boolean),
    }));
  },

  async createHighlight({ title, storyIds, coverUrl }) {
    requireMe();
    const h = chk(await sb.from('story_highlights')
      .insert({ user_id: me.id, title: title.trim(), cover_url: coverUrl })
      .select('id').single());
    if (storyIds?.length) {
      await sb.from('story_highlight_items').insert(storyIds.map(sid => ({ highlight_id: h.id, story_id: sid })));
    }
    return h.id;
  },

  async addStoryToHighlight(highlightId, storyId) {
    requireMe();
    const { error } = await sb.from('story_highlight_items').insert({ highlight_id: highlightId, story_id: storyId });
    if (error && error.code !== '23505') throw new Error(friendly(error.message));
  },

  async deleteHighlight(highlightId) {
    requireMe();
    chk(await sb.from('story_highlights').delete().eq('id', highlightId).eq('user_id', me.id));
  },

  // ---------- Inbox Notes ----------
  async getNotes() {
    requireMe();
    const [followingSet, mutedSet] = await Promise.all([getMyFollowingSet(), getMutedSet()]);
    const ids = [me.id, ...[...followingSet].filter(id => !mutedSet.has(id))];
    const rows = chk(await sb.from('notes')
      .select(`user_id, body, expires_at, created_at, user:profiles!notes_user_id_fkey(${USER_COLS})`)
      .in('user_id', ids).gt('expires_at', new Date().toISOString())
      .order('created_at', { ascending: false }));
    return rows.filter(r => r.user).sort((a, b) => (a.user_id === me.id ? -1 : b.user_id === me.id ? 1 : 0));
  },

  async setNote(body) {
    requireMe();
    const exp = new Date(Date.now() + 24 * 3600 * 1000).toISOString();
    chk(await sb.from('notes').upsert(
      { user_id: me.id, body: body.trim(), expires_at: exp, created_at: new Date().toISOString() },
      { onConflict: 'user_id' }
    ));
  },

  async clearNote() {
    requireMe();
    chk(await sb.from('notes').delete().eq('user_id', me.id));
  },

  // ---------- Direct Messages ----------
  async getDirectUnreadCount() {
    if (!me) return 0;
    const { count } = await sb.from('direct_messages')
      .select('id', { count: 'exact', head: true })
      .eq('recipient_id', me.id).is('read_at', null);
    return count || 0;
  },

  async getDirectInbox() {
    requireMe();
    const rows = chk(await sb.from('direct_messages')
      .select(`id, sender_id, recipient_id, body, image_url, shared_post_id, read_at, created_at,
               sender:profiles!direct_messages_sender_id_fkey(${USER_COLS}),
               recipient:profiles!direct_messages_recipient_id_fkey(${USER_COLS})`)
      .or(`sender_id.eq.${me.id},recipient_id.eq.${me.id}`)
      .order('created_at', { ascending: false }).limit(200));

    const map = new Map();
    for (const m of rows) {
      const peer = m.sender_id === me.id ? m.recipient : m.sender;
      if (!peer) continue;
      const isUnread = m.recipient_id === me.id && !m.read_at;
      if (!map.has(peer.id)) map.set(peer.id, { user: peer, last: m, unread: isUnread ? 1 : 0 });
      else if (isUnread) map.get(peer.id).unread++;
    }
    return [...map.values()];
  },

  async getDirectThread(otherUserId) {
    requireMe();
    const [peerRes, msgsRes, f1Res, f2Res] = await Promise.all([
      sb.from('profiles').select(USER_COLS).eq('id', otherUserId).maybeSingle(),
      sb.from('direct_messages')
        .select(`id, sender_id, recipient_id, body, image_url, shared_post_id, reply_to_id, read_at, liked_by_recipient, reaction, created_at,
                 shared_post:posts!direct_messages_shared_post_id_fkey(id, image_url, caption, user:profiles!posts_user_id_fkey(${USER_COLS}))`)
        .or(`and(sender_id.eq.${me.id},recipient_id.eq.${otherUserId}),and(sender_id.eq.${otherUserId},recipient_id.eq.${me.id})`)
        .order('created_at', { ascending: true }).limit(150),
      sb.from('follows').select('follower_id').eq('follower_id', me.id).eq('following_id', otherUserId).maybeSingle(),
      sb.from('follows').select('follower_id').eq('follower_id', otherUserId).eq('following_id', me.id).maybeSingle(),
    ]);
    const peer = chk(peerRes);
    const messages = chk(msgsRes);
    const isMutual = !!f1Res.data && !!f2Res.data;
    const unreadIds = messages.filter(m => m.recipient_id === me.id && !m.read_at).map(m => m.id);
    if (unreadIds.length) {
      await sb.from('direct_messages').update({ read_at: new Date().toISOString() }).in('id', unreadIds);
    }
    return { peer, messages, isMutual };
  },

  async markDirectRead(otherUserId) {
    if (!me) return;
    await sb.from('direct_messages')
      .update({ read_at: new Date().toISOString() })
      .eq('sender_id', otherUserId).eq('recipient_id', me.id).is('read_at', null);
  },

  subscribeDirect(onChange) {
    if (!me) return () => {};
    const ch = sb.channel(`dm-${me.id}-${Date.now()}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'direct_messages', filter: `recipient_id=eq.${me.id}` }, p => onChange(p))
      .on('postgres_changes', { event: '*', schema: 'public', table: 'direct_messages', filter: `sender_id=eq.${me.id}` }, p => onChange(p))
      .subscribe();
    return () => { try { sb.removeChannel(ch); } catch {} };
  },

  async deleteDirectMessage(id) {
    requireMe();
    chk(await sb.from('direct_messages').delete().eq('id', id).eq('sender_id', me.id));
  },

  async reactDirectMessage(id, emoji) {
    requireMe();
    chk(await sb.from('direct_messages')
      .update({ reaction: emoji || null, liked_by_recipient: emoji === '♥' })
      .eq('id', id).eq('recipient_id', me.id));
  },

  async toggleDirectHeart(id, liked) {
    return this.reactDirectMessage(id, liked ? '♥' : null);
  },

  subscribeDirectTyping(otherUserId, onTyping) {
    if (!me) return { sendTyping() {}, unsubscribe() {} };
    const room = [me.id, otherUserId].sort().join(':');
    const ch = sb.channel(`typing:${room}`, { config: { broadcast: { self: false } } })
      .on('broadcast', { event: 'typing' }, ({ payload }) => {
        if (payload?.from === otherUserId) onTyping();
      })
      .subscribe();
    let lastSent = 0;
    return {
      sendTyping() {
        const now = Date.now();
        if (now - lastSent < 1800) return;
        lastSent = now;
        ch.send({ type: 'broadcast', event: 'typing', payload: { from: me.id } });
      },
      unsubscribe() { try { sb.removeChannel(ch); } catch {} },
    };
  },

  async sendDirectMessage({ recipientId, body = '', imageBlob = null, sharedPostId = null, replyToId = null }) {
    requireMe();
    let imageUrl = null, imagePath = null;
    if (imageBlob) {
      const up = await uploadMedia(imageBlob, `dm-${crypto.randomUUID()}.${imgExt(imageBlob)}`, imgMime(imageBlob));
      imageUrl = up.url; imagePath = up.path;
    }
    const { data, error } = await sb.from('direct_messages')
      .insert({
        sender_id: me.id,
        recipient_id: recipientId,
        body: body.trim() || null,
        image_url: imageUrl,
        image_path: imagePath,
        shared_post_id: sharedPostId || null,
        reply_to_id: replyToId || null,
      })
      .select(`id, sender_id, recipient_id, body, image_url, shared_post_id, reply_to_id, read_at, liked_by_recipient, reaction, created_at,
               shared_post:posts!direct_messages_shared_post_id_fkey(id, image_url, caption, user:profiles!posts_user_id_fkey(${USER_COLS}))`)
      .single();
    if (error) {
      if (/row-level security/i.test(error.message)) throw new Error('You can only message mutuals (people who follow you back).');
      throw new Error(friendly(error.message));
    }
    return data;
  },

  // ---------- Group Chats ----------
  async createGroupChat({ name, memberIds }) {
    requireMe();
    const g = chk(await sb.from('group_chats')
      .insert({ name: name.trim(), created_by: me.id })
      .select('id, name, created_at').single());
    const allIds = [...new Set([me.id, ...(memberIds || [])])];
    chk(await sb.from('group_members').insert(allIds.map(uid => ({ group_id: g.id, user_id: uid }))));
    return g;
  },

  async getGroupInbox() {
    requireMe();
    const memberships = chk(await sb.from('group_members')
      .select('group:group_chats!inner(id, name, created_at)')
      .eq('user_id', me.id));
    const groups = memberships.map(m => m.group).filter(Boolean);
    if (!groups.length) return [];
    const gids = groups.map(g => g.id);
    const [memRes, msgRes] = await Promise.all([
      sb.from('group_members').select(`group_id, user:profiles!group_members_user_id_fkey(${USER_COLS})`).in('group_id', gids),
      sb.from('group_messages').select('id, group_id, body, image_url, shared_post_id, created_at').in('group_id', gids)
        .order('created_at', { ascending: false }).limit(120),
    ]);
    const memMap = new Map();
    for (const r of chk(memRes)) {
      if (!r.user) continue;
      const arr = memMap.get(r.group_id) || [];
      arr.push(r.user); memMap.set(r.group_id, arr);
    }
    const lastMap = new Map();
    for (const m of chk(msgRes)) {
      if (!lastMap.has(m.group_id)) lastMap.set(m.group_id, m);
    }
    return groups.map(g => ({
      ...g,
      members: memMap.get(g.id) || [],
      last: lastMap.get(g.id) || null,
    })).sort((a, b) => (b.last?.created_at || b.created_at).localeCompare(a.last?.created_at || a.created_at));
  },

  async getGroupThread(groupId) {
    requireMe();
    const [gRes, mRes, msgRes] = await Promise.all([
      sb.from('group_chats').select('id, name, created_by, created_at').eq('id', groupId).maybeSingle(),
      sb.from('group_members').select(`user:profiles!group_members_user_id_fkey(${USER_COLS})`).eq('group_id', groupId),
      sb.from('group_messages')
        .select(`id, group_id, sender_id, body, image_url, shared_post_id, reply_to_id, reaction, created_at,
                 sender:profiles!group_messages_sender_id_fkey(${USER_COLS}),
                 shared_post:posts!group_messages_shared_post_id_fkey(id, image_url, caption, user:profiles!posts_user_id_fkey(${USER_COLS}))`)
        .eq('group_id', groupId).order('created_at', { ascending: true }).limit(150),
    ]);
    return { group: chk(gRes), members: chk(mRes).map(r => r.user).filter(Boolean), messages: chk(msgRes) };
  },

  async sendGroupMessage({ groupId, body = '', imageBlob = null, sharedPostId = null, replyToId = null }) {
    requireMe();
    let imageUrl = null, imagePath = null;
    if (imageBlob) {
      const up = await uploadMedia(imageBlob, `grp-${crypto.randomUUID()}.${imgExt(imageBlob)}`, imgMime(imageBlob));
      imageUrl = up.url; imagePath = up.path;
    }
    return chk(await sb.from('group_messages')
      .insert({
        group_id: groupId, sender_id: me.id,
        body: body.trim() || null, image_url: imageUrl, image_path: imagePath,
        shared_post_id: sharedPostId || null, reply_to_id: replyToId || null,
      })
      .select(`id, group_id, sender_id, body, image_url, shared_post_id, reply_to_id, reaction, created_at,
               sender:profiles!group_messages_sender_id_fkey(${USER_COLS}),
               shared_post:posts!group_messages_shared_post_id_fkey(id, image_url, caption, user:profiles!posts_user_id_fkey(${USER_COLS}))`)
      .single());
  },

  async reactGroupMessage(id, emoji) {
    requireMe();
    chk(await sb.from('group_messages').update({ reaction: emoji || null }).eq('id', id));
  },

  async deleteGroupMessage(id) {
    requireMe();
    chk(await sb.from('group_messages').delete().eq('id', id).eq('sender_id', me.id));
  },

  async leaveGroup(groupId) {
    requireMe();
    chk(await sb.from('group_members').delete().eq('group_id', groupId).eq('user_id', me.id));
  },

  subscribeGroup(groupId, onChange) {
    if (!me) return () => {};
    const ch = sb.channel(`grp-${groupId}-${Date.now()}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'group_messages', filter: `group_id=eq.${groupId}` }, p => onChange(p))
      .subscribe();
    return () => { try { sb.removeChannel(ch); } catch {} };
  },

  // ---------- Moderation / Safety ----------
  async submitReport({ targetType, targetId, reason, details = '' }) {
    requireMe();
    chk(await sb.from('reports').insert({
      reporter_id: me.id, target_type: targetType, target_id: targetId,
      reason, details: details.trim() || null,
    }));
  },

  // ---------- Web Push Subscriptions & Live In-App Notifications ----------
  async savePushSubscription(sub) {
    requireMe();
    const json = typeof sub.toJSON === 'function' ? sub.toJSON() : sub;
    const endpoint = json?.endpoint;
    const p256dh = json?.keys?.p256dh;
    const auth = json?.keys?.auth;
    if (!endpoint || !p256dh || !auth) throw new Error('Invalid push subscription');
    chk(await sb.from('push_subscriptions').upsert({
      user_id: me.id,
      endpoint,
      p256dh,
      auth,
      user_agent: (navigator.userAgent || '').slice(0, 240),
      updated_at: new Date().toISOString(),
    }, { onConflict: 'endpoint' }));
  },

  async deletePushSubscription(endpoint) {
    if (!me || !endpoint) return;
    await sb.from('push_subscriptions').delete().eq('user_id', me.id).eq('endpoint', endpoint);
  },

  async sendTestPush() {
    requireMe();
    const { data: sess } = await sb.auth.getSession();
    const token = sess?.session?.access_token;
    if (!token) throw new Error('Sign in required');
    const res = await fetch(`${SUPABASE_URL}/functions/v1/send-push`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
        apikey: SUPABASE_ANON_KEY,
      },
      body: JSON.stringify({ test: true }),
    });
    const out = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(out.error || `Push failed (${res.status})`);
    return out;
  },

  subscribeLiveNotifications(onEvent) {
    if (!me) return () => {};
    const myId = me.id;
    const profileCache = new Map();
    const getActor = async uid => {
      if (!uid) return null;
      if (profileCache.has(uid)) return profileCache.get(uid);
      const { data } = await sb.from('profiles').select(USER_COLS).eq('id', uid).maybeSingle();
      if (data) profileCache.set(uid, data);
      return data || null;
    };

    const ch = sb.channel(`rg-notifs-${myId}-${Date.now()}`)
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'direct_messages', filter: `recipient_id=eq.${myId}` }, async p => {
        const row = p.new;
        if (!row || row.sender_id === myId) return;
        const u = await getActor(row.sender_id);
        const who = `@${u?.username || 'Someone'}`;
        const txt = (row.body || '').trim();
        const body = txt ? `${who}: ${txt}` : (row.image_url ? `${who} sent a photo` : row.shared_post_id ? `${who} shared a post` : `${who} sent a message`);
        onEvent({ kind: 'dm', title: 'Retrogram', body, avatarUrl: u?.avatar_url, url: `/direct/${row.sender_id}`, actorId: row.sender_id });
      })
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'group_messages' }, async p => {
        const row = p.new;
        if (!row || row.sender_id === myId) return;
        const [u, gRes] = await Promise.all([
          getActor(row.sender_id),
          sb.from('group_chats').select('id, name').eq('id', row.group_id).maybeSingle(),
        ]);
        if (!gRes.data) return;
        const who = `@${u?.username || 'Someone'}`;
        const txt = (row.body || '').trim();
        const body = txt
          ? `${who} in ${gRes.data.name}: ${txt}`
          : (row.image_url ? `${who} sent a photo in ${gRes.data.name}` : row.shared_post_id ? `${who} shared a post in ${gRes.data.name}` : `${who} sent a message in ${gRes.data.name}`);
        onEvent({ kind: 'group', title: 'Retrogram', body, avatarUrl: u?.avatar_url, url: `/group/${row.group_id}`, groupId: row.group_id });
      })
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'follow_requests', filter: `target_id=eq.${myId}` }, async p => {
        const row = p.new;
        if (!row || row.requester_id === myId) return;
        const u = await getActor(row.requester_id);
        onEvent({ kind: 'request', title: 'Retrogram', body: `@${u?.username || 'Someone'} requested to follow you`, avatarUrl: u?.avatar_url, url: '/activity' });
      })
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'follows', filter: `following_id=eq.${myId}` }, async p => {
        const row = p.new;
        if (!row || row.follower_id === myId) return;
        const u = await getActor(row.follower_id);
        onEvent({ kind: 'follow', title: 'Retrogram', body: `@${u?.username || 'Someone'} started following you`, avatarUrl: u?.avatar_url, url: u ? `/u/${u.username}` : '/activity' });
      })
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'likes' }, async p => {
        const row = p.new;
        if (!row || row.user_id === myId) return;
        const { data: post } = await sb.from('posts').select('id, user_id').eq('id', row.post_id).maybeSingle();
        if (!post || post.user_id !== myId) return;
        const u = await getActor(row.user_id);
        onEvent({ kind: 'like', title: 'Retrogram', body: `@${u?.username || 'Someone'} liked your post`, avatarUrl: u?.avatar_url, url: `/p/${row.post_id}` });
      })
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'comments' }, async p => {
        const row = p.new;
        if (!row || row.user_id === myId) return;
        const { data: post } = await sb.from('posts').select('id, user_id').eq('id', row.post_id).maybeSingle();
        if (!post || post.user_id !== myId) return;
        const u = await getActor(row.user_id);
        onEvent({ kind: 'comment', title: 'Retrogram', body: `@${u?.username || 'Someone'} commented: ${(row.body || '').slice(0, 90)}`, avatarUrl: u?.avatar_url, url: `/p/${row.post_id}` });
      })
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'post_tags', filter: `tagged_user_id=eq.${myId}` }, async p => {
        const row = p.new;
        if (!row) return;
        const { data: post } = await sb.from('posts').select('id, user_id').eq('id', row.post_id).maybeSingle();
        if (!post || post.user_id === myId) return;
        const u = await getActor(post.user_id);
        onEvent({ kind: 'tag', title: 'Retrogram', body: `@${u?.username || 'Someone'} tagged you in a photo`, avatarUrl: u?.avatar_url, url: `/p/${row.post_id}` });
      })
      .subscribe();

    return () => { try { sb.removeChannel(ch); } catch {} };
  },
};
