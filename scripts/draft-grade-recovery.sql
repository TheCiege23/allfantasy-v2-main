WITH saved AS (
  SELECT g.id, g."leagueId", g.season, g."rosterId", g.breakdown, g.score, g.grade,
    (g.breakdown->>'slot')::int AS seat, (g.breakdown->>'rank')::int AS prior_rank,
    (g.breakdown->>'pickCount')::int AS expected,
    count(*) over(partition by g."leagueId", g.season) AS group_size
  FROM draft_grades g
), verified AS (
  SELECT g.id, g.seat, g.prior_rank, g.grade, g.score, s.id AS session_key, g.group_size, g.season,
    l.sport, s.rounds, s."teamCount" AS teams, s."draftType" AS format,
    p.overall, p.round, p.position, p."byeWeek", p."playerId",
    (p."pickMetadata"->>'adpAtPick')::numeric AS adp,
    (x->>'valueScore')::numeric AS delta,
    md5(g.id || g.breakdown::text || g.grade || g.score::text || p::text || s.version::text) AS stamp,
    r."managerUserId" IS NOT NULL AS managed
  FROM saved g
  JOIN leagues l ON l.id=g."leagueId" AND l.season::text=g.season
  JOIN rosters r ON r.id=g."rosterId" AND r."leagueId"=g."leagueId"
  CROSS JOIN LATERAL jsonb_array_elements(g.breakdown->'picks') AS x
  JOIN draft_picks p ON p.id=x->>'id' AND p."rosterId"=g."rosterId"
    AND p.overall=(x->>'overall')::int AND p.position=x->>'position'
    AND p."playerName"=x->>'playerName' AND p.slot=g.seat
  JOIN draft_sessions s ON s.id=p."sessionId" AND s."leagueId"=g."leagueId"
  WHERE s.status='completed' AND s."sessionKind"='live' AND s."draftType" IN ('snake','linear')
    AND s."draftModeLabel" IS NULL AND s."keeperSelections" IS NULL
    AND (coalesce(s."seasonYear",0)=0 OR s."seasonYear"::text=g.season)
    AND s."teamCount"=g.group_size AND s.rounds=g.expected
    AND jsonb_array_length(g.breakdown->'picks')=g.expected
    AND g.breakdown->>'gradeVersion' IS NULL
    AND EXISTS (SELECT FROM jsonb_array_elements(s."slotOrder") k
      WHERE k->>'rosterId'=g."rosterId" AND k->>'slot'=g.seat::text)
    AND coalesce((p."pickMetadata"->>'adpAtPick')::numeric, p.overall)=(x->>'adp')::numeric
    AND (x->>'valueScore') IS NOT NULL
    AND abs((x->>'valueScore')::numeric - ((x->>'adp')::numeric-p.overall))<=0.051
), eligible AS (
  SELECT session_key, season, sport, teams, rounds, format, md5(string_agg(stamp,'' ORDER BY overall)) AS fingerprint
  FROM verified v
  GROUP BY session_key, season, sport, teams, rounds, format
  HAVING count(*)=teams*rounds AND count(distinct overall)=teams*rounds
    AND count(distinct "playerId")=teams*rounds AND min(overall)=1 AND max(overall)=teams*rounds
    AND count(distinct seat)=teams AND min(seat)=1 AND max(seat)=teams
    AND count(distinct id)=teams AND count(distinct (seat,round))=teams*rounds
    AND bool_and(round=1+(overall-1)/teams AND (adp IS NULL OR adp>0))
    AND bool_or(delta<>0) AND count(adp)>=teams*rounds*0.8
    AND NOT EXISTS (SELECT FROM verified w WHERE w.session_key=v.session_key
      GROUP BY w.seat HAVING count(w.adp)=0)
    AND (SELECT count(*) FROM draft_picks d WHERE d."sessionId"=v.session_key)=teams*rounds
)
SELECT e.fingerprint, e.season, e.sport, e.teams, e.rounds, e.format,
  jsonb_agg(jsonb_build_array(v.seat,v.position,v."byeWeek",v.adp) ORDER BY v.overall) AS picks,
  jsonb_agg(jsonb_build_array(v.seat,v.prior_rank,v.grade,v.score,v.managed) ORDER BY v.seat)
    FILTER (WHERE v.round=1) AS previous
FROM eligible e JOIN verified v ON e.session_key=v.session_key
GROUP BY e.fingerprint,e.season,e.sport,e.teams,e.rounds,e.format ORDER BY e.fingerprint
