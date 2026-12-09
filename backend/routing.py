"""Dijkstra shortest walks over a graph whose edges preserve source road geometry."""
import heapq
import math


class WalkingGraph:
    def __init__(self, data):
        self.data = data
        self.adjacency = [[] for _ in data["nodes"]]
        for index, (a, b, weight, _) in enumerate(data["edges"]):
            self.adjacency[a].append((b, weight, index, False))
            self.adjacency[b].append((a, weight, index, True))

    def route(self, source_key, target_key):
        return self.routes(source_key, [target_key])[0]

    def routes(self, source_key, target_keys):
        """Walks from one origin to several destinations with a single shortest-path search."""
        source = self.data["origins"].get(source_key)
        targets = [self.data["origins"].get(key) for key in target_keys]
        if source is None or any(t is None for t in targets):
            raise KeyError("Unknown building or place")
        start = source["node"]
        waiting = {t["node"] for t in targets if t["node"] >= 0 and start >= 0}
        queue, distance, previous = [(0, start)], {start: 0}, {}
        while queue and waiting and start >= 0:
            current, node = heapq.heappop(queue)
            if current != distance.get(node):
                continue
            waiting.discard(node)
            for other, weight, edge, reverse in self.adjacency[node]:
                candidate = current + weight
                if candidate < distance.get(other, math.inf):
                    distance[other] = candidate
                    previous[other] = (node, edge, reverse)
                    heapq.heappush(queue, (candidate, other))
        return [self._path(source_key, key, source, target, distance, previous)
                for key, target in zip(target_keys, targets)]

    def _path(self, source_key, target_key, source, target, distance, previous):
        start, finish = source["node"], target["node"]
        if start < 0 or finish < 0:
            return None
        if source_key == target_key:
            return {"meters": 0, "points": [source["point"]], "accessMeters": 0}
        if finish not in distance:
            return None
        path, node = [], finish
        while node != start:
            node, edge, reverse = previous[node]
            points = self.data["edges"][edge][3]
            path.append(list(reversed(points)) if reverse else points)
        points = [source["point"], self.data["nodes"][start]]
        for part in reversed(path):
            points.extend(part)
        points.append(target["point"])
        access = source["offset"] + target["offset"]
        return {"meters": math.ceil(distance[finish] + access), "points": points,
                "accessMeters": math.ceil(access)}

    def nearest(self, place_ids):
        """One multi-source search finds the nearest counted place for every origin."""
        distances, targets, queue = {}, {}, []
        place_index = {p: i for i, p in enumerate(self.data["placeIds"])}
        for place_id in sorted(place_ids):
            source = self.data["origins"].get("p:" + place_id)
            if source is None or place_id not in place_index:
                raise KeyError("Unknown place")
            node, offset = source["node"], source["offset"]
            if node >= 0 and offset < distances.get(node, math.inf):
                distances[node], targets[node] = offset, place_index[place_id]
                heapq.heappush(queue, (offset, node))
        while queue:
            distance, node = heapq.heappop(queue)
            if distance != distances.get(node):
                continue
            for other, weight, _, _ in self.adjacency[node]:
                candidate = distance + weight
                if candidate < distances.get(other, math.inf):
                    distances[other], targets[other] = candidate, targets[node]
                    heapq.heappush(queue, (candidate, other))
        meters, nearest = [], []
        selected = set(place_ids)
        for key in self.data["entityKeys"]:
            origin = self.data["origins"][key]
            node = origin["node"]
            if key.startswith("p:") and key[2:] in selected:
                meters.append(0)
                nearest.append(place_index[key[2:]])
            else:
                value = distances.get(node, math.inf) + origin["offset"]
                meters.append(math.ceil(value) if math.isfinite(value) else -1)
                nearest.append(targets.get(node, -1))
        return {"meters": meters, "places": nearest}
