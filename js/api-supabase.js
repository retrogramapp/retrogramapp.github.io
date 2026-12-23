// Real backend: Supabase (accounts, database, media storage, Direct Messages, privacy).
import { createClient } from 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/+esm';
import { SUPABASE_URL, SUPABASE_ANON_KEY } from './config.js';

const sb = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, { auth: { flowType: 'pkce' } });
const BUCKET = 'photos';
let me = null;

const USER_COLS = 'id, username, full_name, avatar_url, is_private';
const POST_SELECT =
  `id, image_url, caption, filter, location, media_type, video_url, duration_sec, hashtags, created_at, user_id,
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
  let saved = new Set();
  const commentMap = new Map();
  const tasks = [
    sb.from('comments')
      .select(`id, post_id, body, created_at, user:profiles!comments_user_id_fkey(${USER_COLS})`)
      .in('post_id', ids).order('created_at', { ascending: false }).limit(Math.min(120, ids.length * 4)),
  ];
  if (me) {
    tasks.push(
      sb.from('likes').select('post_id').eq('user_id', me.id).in('post_id', ids),
      sb.from('bookmarks').select('post_id').eq('user_id', me.id).in('post_id', ids),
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
    saved = new Set(chk(results[2]).map(r => r.post_id));
  }
  return rows.map(r => ({
    id: r.id,
    image_url: r.image_url,
    caption: r.caption,
    filter: r.filter,
    location: r.location || null,
    media_type: r.media_type || 'image',
    video_url: r.video_url || null,
    duration_sec: r.duration_sec || null,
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
    bookmarked_by_me: saved.has(r.id),
  }));
}

async function uploadMedia(blob, name, contentType = 'image/jpeg') {
  const path = `${me.id}/${name}`;
  chk(await sb.storage.from(BUCKET).upload(path, blob, { contentType, upsert: false }));
  const { data } = sb.storage.from(BUCKET).getPublicUrl(path);
  return { path, url: data.publicUrl };
}

function requireMe() {
  if (!me) throw new Error('Please log in first.');
}

async function getMyFollowingSet() {
  if (!me) return new Set();
  const rows = chk(await sb.from('follows').select('following_id').eq('follower_id', me.id));
  return new Set(rows.map(r => r.following_id));
}

async function getBlockedSet() {
  if (!me) return new Set();
  const rows = chk(await sb.from('blocks').select('blocker_id, blocked_id')
    .or(`blocker_id.eq.${me.id},blocked_id.eq.${me.id}`));
  const s = new Set();
  for (const r of rows) {
    if (r.blocker_id !== me.id) s.add(r.blocker_id);
    if (r.blocked_id !== me.id) s.add(r.blocked_id);
  }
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
    const [posts, followers, following, followRow, reqRow, blockRow] = await Promise.all([
      sb.from('posts').select('id', { count: 'exact', head: true }).eq('user_id', p.id),
      sb.from('follows').select('follower_id', { count: 'exact', head: true }).eq('following_id', p.id),
      sb.from('follows').select('following_id', { count: 'exact', head: true }).eq('follower_id', p.id),
      me && me.id !== p.id
        ? sb.from('follows').select('follower_id').eq('follower_id', me.id).eq('following_id', p.id).maybeSingle()
        : Promise.resolve({ data: null }),
      me && me.id !== p.id
        ? sb.from('follow_requests').select('requester_id').eq('requester_id', me.id).eq('target_id', p.id).maybeSingle()
        : Promise.resolve({ data: null }),
      me && me.id !== p.id
        ? sb.from('blocks').select('blocker_id').eq('blocker_id', me.id).eq('blocked_id', p.id).maybeSingle()
        : Promise.resolve({ data: null }),
    ]);
    const isFollowing = !!followRow.data;
    const isRequested = !!reqRow.data;
    const isBlocked = !!blockRow.data;
    const canView = !isBlocked && (me?.id === p.id || !p.is_private || isFollowing);
    return {
      ...p,
      post_count: posts.count || 0,
      follower_count: followers.count || 0,
      following_count: following.count || 0,
      is_following: isFollowing,
      is_requested: isRequested,
      is_blocked: isBlocked,
      can_view_posts: canView,
    };
  },

  async updateProfile({ username, fullName, bio, website, isPrivate, avatarBlob, removeAvatar = false }) {
    requireMe();
    const patch = {
      full_name: fullName || null,
      bio: bio || null,
      website: website || null,
      is_private: !!isPrivate,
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
      const { url } = await uploadMedia(avatarBlob, `avatar-${Date.now()}.jpg`, 'image/jpeg');
      patch.avatar_url = url;
    }
    me = chk(await sb.from('profiles').update(patch).eq('id', me.id).select().single());
    return me;
  },

  async follow(userId) {
    requireMe();
    const target = chk(await sb.from('profiles').select('id, is_private').eq('id', userId).maybeSingle());
    if (!target) throw new Error('User not found.');
    if (target.is_private) {
      const { error } = await sb.from('follow_requests').insert({ requester_id: me.id, target_id: userId });
      if (error && error.code !== '23505') throw new Error(friendly(error.message));
      return { status: 'requested' };
    }
    const { error } = await sb.from('follows').insert({ follower_id: me.id, following_id: userId });
    if (error && error.code !== '23505') throw new Error(friendly(error.message));
    return { status: 'following' };
  },

  async unfollow(userId) {
    requireMe();
    await Promise.all([
      sb.from('follows').delete().eq('follower_id', me.id).eq('following_id', userId),
      sb.from('follow_requests').delete().eq('requester_id', me.id).eq('target_id', userId),
    ]);
  },

  async removeFollower(followerId) {
    requireMe();
    chk(await sb.from('follows').delete().eq('follower_id', followerId).eq('following_id', me.id));
  },

  async getFollowRequests() {
    requireMe();
    const rows = chk(await sb.from('follow_requests')
      .select(`created_at, user:profiles!follow_requests_requester_id_fkey(${USER_COLS})`)
      .eq('target_id', me.id).order('created_at', { ascending: false }));
    return rows.filter(r => r.user);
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
    // Sever any follow relationships in both directions
    await Promise.all([
      sb.from('follows').delete().eq('follower_id', me.id).eq('following_id', userId),
      sb.from('follows').delete().eq('follower_id', userId).eq('following_id', me.id),
      sb.from('follow_requests').delete().eq('requester_id', me.id).eq('target_id', userId),
      sb.from('follow_requests').delete().eq('requester_id', userId).eq('target_id', me.id),
    ]);
  },

  async unblockUser(userId) {
    requireMe();
    chk(await sb.from('blocks').delete().eq('blocker_id', me.id).eq('blocked_id', userId));
  },

  async getBlockedUsers() {
    requireMe();
    const rows = chk(await sb.from('blocks')
      .select(`u:profiles!blocks_blocked_id_fkey(${USER_COLS})`)
      .eq('blocker_id', me.id).order('created_at', { ascending: false }));
    return rows.map(r => r.u).filter(Boolean);
  },

  async getFeed({ before = null, limit = 15 } = {}) {
    requireMe();
    const f = chk(await sb.from('follows').select('following_id').eq('follower_id', me.id));
    const ids = [me.id, ...f.map(x => x.following_id)];
    let q = sb.from('posts').select(POST_SELECT)
      .in('user_id', ids).order('created_at', { ascending: false }).limit(limit);
    if (before) q = q.lt('created_at', before);
    return decorate(chk(await q));
  },

  async getExplore({ before = null, limit = 24 } = {}) {
    let q = sb.from('posts').select('id, image_url, media_type, created_at')
      .order('created_at', { ascending: false }).limit(limit);
    if (before) q = q.lt('created_at', before);
    return chk(await q);
  },

  async getUserPosts(userId, { full = false, before = null, limit = 30 } = {}) {
    let q = sb.from('posts')
      .select(full ? POST_SELECT : 'id, image_url, media_type, created_at')
      .eq('user_id', userId).order('created_at', { ascending: false }).limit(limit);
    if (before) q = q.lt('created_at', before);
    const rows = chk(await q);
    return full ? decorate(rows) : rows;
  },

  async getUserPlaces(userId) {
    const rows = chk(await sb.from('posts')
      .select('id, image_url, location, location_lower, created_at')
      .eq('user_id', userId).not('location', 'is', null)
      .order('created_at', { ascending: false }).limit(120));
    const map = new Map();
    for (const r of rows) {
      const k = r.location_lower || r.location.toLowerCase();
      if (!map.has(k)) map.set(k, { location: r.location, count: 1, thumb: r.image_url });
      else map.get(k).count++;
    }
    return [...map.values()];
  },

  async getTaggedPosts(userId) {
    const rows = chk(await sb.from('post_tags')
      .select('post:posts!post_tags_post_id_fkey!inner(id, image_url, media_type, created_at)')
      .eq('tagged_user_id', userId).order('created_at', { ascending: false }).limit(60));
    return rows.map(r => r.post).filter(Boolean);
  },

  async getSavedPosts() {
    requireMe();
    const rows = chk(await sb.from('bookmarks')
      .select('post:posts!bookmarks_post_id_fkey!inner(id, image_url, media_type, created_at)')
      .eq('user_id', me.id).order('created_at', { ascending: false }).limit(60));
    return rows.map(r => r.post).filter(Boolean);
  },

  async getHashtagPosts(tag, { before = null, limit = 30 } = {}) {
    const clean = tag.toLowerCase().replace(/^#/, '');
    let q = sb.from('posts').select('id, image_url, media_type, created_at', { count: 'exact' })
      .contains('hashtags', [clean]).order('created_at', { ascending: false }).limit(limit);
    if (before) q = q.lt('created_at', before);
    const { data, count, error } = await q;
    if (error) throw new Error(friendly(error.message));
    return { posts: data || [], count: count || 0 };
  },

  async getLocationPosts(location, { before = null, limit = 30 } = {}) {
    const clean = location.trim().toLowerCase();
    let q = sb.from('posts').select('id, image_url, media_type, created_at', { count: 'exact' })
      .eq('location_lower', clean).order('created_at', { ascending: false }).limit(limit);
    if (before) q = q.lt('created_at', before);
    const { data, count, error } = await q;
    if (error) throw new Error(friendly(error.message));
    return { posts: data || [], count: count || 0 };
  },

  async getPost(id) {
    const row = chk(await sb.from('posts').select(POST_SELECT).eq('id', id).maybeSingle());
    if (!row) return null;
    return (await decorate([row]))[0];
  },

  async createPost({ blob, videoFile = null, durationSec = null, caption = '', filter = 'normal', location = '', tags = [] }) {
    requireMe();
    const img = await uploadMedia(blob, `${crypto.randomUUID()}.jpg`, 'image/jpeg');
    let videoUrl = null, videoPath = null, mediaType = 'image';
    if (videoFile) {
      const ext = (videoFile.name?.split('.').pop() || 'mp4').toLowerCase().replace(/[^a-z0-9]/g, '') || 'mp4';
      const mime = videoFile.type || (ext === 'webm' ? 'video/webm' : ext === 'mov' ? 'video/quicktime' : 'video/mp4');
      const vid = await uploadMedia(videoFile, `${crypto.randomUUID()}.${ext}`, mime);
      videoUrl = vid.url;
      videoPath = vid.path;
      mediaType = 'video';
    }
    const hashtags = extractHashtags(caption);
    const row = chk(await sb.from('posts')
      .insert({
        user_id: me.id,
        image_url: img.url,
        image_path: img.path,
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
      const tagRows = tags.map(t => ({
        post_id: row.id,
        tagged_user_id: t.user.id,
        x: Number(t.x.toFixed(4)),
        y: Number(t.y.toFixed(4)),
      }));
      await sb.from('post_tags').insert(tagRows);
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

  async deletePost(id) {
    requireMe();
    const row = chk(await sb.from('posts').select('image_path, video_path').eq('id', id).eq('user_id', me.id).maybeSingle());
    if (!row) return;
    chk(await sb.from('posts').delete().eq('id', id));
    const paths = [row.image_path, row.video_path].filter(Boolean);
    if (paths.length) await sb.storage.from(BUCKET).remove(paths);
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

  async bookmark(postId) {
    requireMe();
    const { error } = await sb.from('bookmarks').insert({ user_id: me.id, post_id: postId });
    if (error && error.code !== '23505') throw new Error(friendly(error.message));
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

  // Activity -> You: likes, comments, follows, and photo tags on your stuff
  async getActivity() {
    requireMe();
    const [likes, comments, follows, tags] = await Promise.all([
      sb.from('likes').select(`created_at, user:profiles!likes_user_id_fkey(${USER_COLS}), post:posts!likes_post_id_fkey!inner(id, image_url, user_id)`)
        .eq('post.user_id', me.id).neq('user_id', me.id)
        .order('created_at', { ascending: false }).limit(40),
      sb.from('comments').select(`body, created_at, user:profiles!comments_user_id_fkey(${USER_COLS}), post:posts!comments_post_id_fkey!inner(id, image_url, user_id)`)
        .eq('post.user_id', me.id).neq('user_id', me.id)
        .order('created_at', { ascending: false }).limit(40),
      sb.from('follows').select(`created_at, user:profiles!follows_follower_id_fkey(${USER_COLS})`)
        .eq('following_id', me.id)
        .order('created_at', { ascending: false }).limit(40),
      sb.from('post_tags').select(`created_at, post:posts!post_tags_post_id_fkey!inner(id, image_url, user:profiles!posts_user_id_fkey(${USER_COLS}))`)
        .eq('tagged_user_id', me.id)
        .order('created_at', { ascending: false }).limit(20),
    ]);
    const items = [
      ...chk(likes).map(r => ({ type: 'like', ...r })),
      ...chk(comments).map(r => ({ type: 'comment', ...r })),
      ...chk(follows).map(r => ({ type: 'follow', ...r })),
      ...chk(tags)
        .filter(r => r.post?.user && r.post.user.id !== me.id)
        .map(r => ({ type: 'tag', created_at: r.created_at, user: r.post.user, post: { id: r.post.id, image_url: r.post.image_url } })),
    ];
    return items.sort((a, b) => b.created_at.localeCompare(a.created_at)).slice(0, 60);
  },

  // Activity -> Following: classic 2014 social feed of what friends liked, commented, or followed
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
    const rows = chk(await sb.from('posts').select('hashtags').order('created_at', { ascending: false }).limit(250));
    const counts = new Map();
    for (const r of rows) {
      for (const t of (r.hashtags || [])) {
        if (!clean || t.includes(clean)) counts.set(t, (counts.get(t) || 0) + 1);
      }
    }
    return [...counts.entries()]
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
      .slice(0, 25)
      .map(([tag, count]) => ({ tag, count }));
  },

  async searchLocations(q = '') {
    const clean = q.toLowerCase().trim();
    let query = sb.from('posts').select('location, location_lower')
      .not('location', 'is', null).order('created_at', { ascending: false }).limit(250);
    if (clean) query = query.ilike('location', `%${clean}%`);
    const rows = chk(await query);
    const counts = new Map();
    const labels = new Map();
    for (const r of rows) {
      const k = r.location_lower || r.location.toLowerCase();
      counts.set(k, (counts.get(k) || 0) + 1);
      if (!labels.has(k)) labels.set(k, r.location);
    }
    return [...counts.entries()]
      .sort((a, b) => b[1] - a[1])
      .slice(0, 25)
      .map(([k, count]) => ({ location: labels.get(k), count }));
  },

  // ---------- Direct Messages (Retrogram Direct) ----------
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
      if (!map.has(peer.id)) {
        map.set(peer.id, { user: peer, last: m, unread: isUnread ? 1 : 0 });
      } else if (isUnread) {
        map.get(peer.id).unread++;
      }
    }
    return [...map.values()];
  },

  async getDirectThread(otherUserId) {
    requireMe();
    const [peerRes, msgsRes] = await Promise.all([
      sb.from('profiles').select(USER_COLS).eq('id', otherUserId).maybeSingle(),
      sb.from('direct_messages')
        .select(`id, sender_id, recipient_id, body, image_url, shared_post_id, read_at, liked_by_recipient, created_at,
                 shared_post:posts!direct_messages_shared_post_id_fkey(id, image_url, caption, user:profiles!posts_user_id_fkey(${USER_COLS}))`)
        .or(`and(sender_id.eq.${me.id},recipient_id.eq.${otherUserId}),and(sender_id.eq.${otherUserId},recipient_id.eq.${me.id})`)
        .order('created_at', { ascending: true }).limit(150),
    ]);
    const peer = chk(peerRes);
    const messages = chk(msgsRes);
    // Mark incoming unread messages as read
    const unreadIds = messages.filter(m => m.recipient_id === me.id && !m.read_at).map(m => m.id);
    if (unreadIds.length) {
      await sb.from('direct_messages').update({ read_at: new Date().toISOString() }).in('id', unreadIds);
    }
    return { peer, messages };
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
      .on('postgres_changes', {
        event: '*', schema: 'public', table: 'direct_messages',
        filter: `recipient_id=eq.${me.id}`,
      }, payload => onChange(payload))
      .on('postgres_changes', {
        event: '*', schema: 'public', table: 'direct_messages',
        filter: `sender_id=eq.${me.id}`,
      }, payload => onChange(payload))
      .subscribe();
    return () => { try { sb.removeChannel(ch); } catch {} };
  },

  async deleteDirectMessage(id) {
    requireMe();
    chk(await sb.from('direct_messages').delete().eq('id', id).eq('sender_id', me.id));
  },

  async toggleDirectHeart(id, liked) {
    requireMe();
    chk(await sb.from('direct_messages').update({ liked_by_recipient: !!liked }).eq('id', id).eq('recipient_id', me.id));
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

  async sendDirectMessage({ recipientId, body = '', imageBlob = null, sharedPostId = null }) {
    requireMe();
    let imageUrl = null, imagePath = null;
    if (imageBlob) {
      const up = await uploadMedia(imageBlob, `dm-${crypto.randomUUID()}.jpg`, 'image/jpeg');
      imageUrl = up.url; imagePath = up.path;
    }
    return chk(await sb.from('direct_messages')
      .insert({
        sender_id: me.id,
        recipient_id: recipientId,
        body: body.trim() || null,
        image_url: imageUrl,
        image_path: imagePath,
        shared_post_id: sharedPostId || null,
      })
      .select(`id, sender_id, recipient_id, body, image_url, shared_post_id, read_at, liked_by_recipient, created_at,
               shared_post:posts!direct_messages_shared_post_id_fkey(id, image_url, caption, user:profiles!posts_user_id_fkey(${USER_COLS}))`)
      .single());
  },

  // ---------- Moderation / Safety ----------
  async submitReport({ targetType, targetId, reason, details = '' }) {
    requireMe();
    chk(await sb.from('reports').insert({
      reporter_id: me.id,
      target_type: targetType,
      target_id: targetId,
      reason,
      details: details.trim() || null,
    }));
  },
};
